//go:build e2e

package e2e

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/google/uuid"
	_ "github.com/lib/pq"
)

const (
	api    = "http://localhost:8080/api/v1/videos"
	bucket = "vidtube-videos-1"
)

func TestUpload(t *testing.T) {
	dsn := os.Getenv("E2E_DB_URL")
	if dsn == "" {
		t.Fatal("Set E2E_DB_URL to the running local Postgres database (see README)")
	}
	path := os.Getenv("E2E_VIDEO_PATH")
	if path == "" {
		path = filepath.Join("..", "..", "test_videos", "sample-5s-360p.mp4")
	}
	video, err := os.ReadFile(path)
	check(t, err)
	if len(video) == 0 {
		t.Fatal("Sample video is empty")
	}
	origin := os.Getenv("E2E_ORIGIN")
	if origin == "" {
		origin = "http://localhost:5173"
	}

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	db, err := sql.Open("postgres", dsn)
	check(t, err)
	t.Cleanup(func() { db.Close() })
	check(t, db.PingContext(ctx))
	s3client := s3.New(s3.Options{
		Region:       "us-east-1",
		Credentials:  credentials.NewStaticCredentialsProvider("key", "secret", "sessionstring"),
		BaseEndpoint: aws.String("http://localhost:4566"),
		UsePathStyle: true,
		HTTPClient:   &http.Client{Timeout: 15 * time.Second},
	})

	title := "upload-e2e-" + uuid.NewString()
	var authorID int64
	check(t, db.QueryRowContext(ctx,
		"INSERT INTO users (email, name, hash) VALUES ($1, $2, $3) RETURNING id",
		title+"@example.invalid", "Upload E2E", "unused-test-password").Scan(&authorID))
	t.Cleanup(func() { cleanup(t, db, s3client, authorID) })

	t.Log("Create a pending video and confirm it is hidden")
	body, err := json.Marshal(map[string]any{"title": title, "authorID": authorID})
	check(t, err)
	created, _ := request(t, ctx, http.MethodPost, api, body,
		http.Header{"Content-Type": {"application/json"}}, http.StatusCreated)
	var upload struct {
		ID  string `json:"id"`
		URL string `json:"uploadURL"`
	}
	check(t, json.Unmarshal(created, &upload))
	_, err = uuid.Parse(upload.ID)
	check(t, err)
	key := "videos/" + upload.ID + "/original.mp4"
	if !strings.HasPrefix(upload.URL, "http://localhost:4566/"+bucket+"/"+key+"?") {
		t.Fatal("Expected a presigned upload URL for the local bucket and new video")
	}
	status := func() string {
		var value string
		check(t, db.QueryRowContext(ctx, "SELECT status FROM videos WHERE public_id = $1", upload.ID).Scan(&value))
		return value
	}
	if got := status(); got != "pending" {
		t.Fatalf("Initial status = %q, want pending", got)
	}
	if listed(t, ctx, upload.ID, title) {
		t.Fatal("Pending video is visible in the API")
	}

	t.Log("Check browser CORS and upload through the presigned URL")
	_, headers := request(t, ctx, http.MethodOptions, upload.URL, nil, http.Header{
		"Origin": {origin}, "Access-Control-Request-Method": {"PUT"},
		"Access-Control-Request-Headers": {"content-type"},
	}, http.StatusOK, http.StatusNoContent)
	if headers.Get("Access-Control-Allow-Origin") != origin ||
		!containsToken(headers.Get("Access-Control-Allow-Methods"), "PUT") ||
		!(containsToken(headers.Get("Access-Control-Allow-Headers"), "content-type") || headers.Get("Access-Control-Allow-Headers") == "*") {
		t.Fatalf("Preflight does not allow %s to PUT video/mp4: %v", origin, headers)
	}
	_, headers = request(t, ctx, http.MethodPut, upload.URL, video,
		http.Header{"Content-Type": {"video/mp4"}, "Origin": {origin}}, http.StatusOK)
	if headers.Get("Access-Control-Allow-Origin") != origin {
		t.Fatal("PUT response lacks browser CORS permission")
	}

	t.Log("Verify the stored object matches the original bytes")
	object, err := s3client.GetObject(ctx, &s3.GetObjectInput{Bucket: aws.String(bucket), Key: aws.String(key)})
	check(t, err)
	stored, err := io.ReadAll(object.Body)
	object.Body.Close()
	check(t, err)
	if !bytes.Equal(stored, video) {
		t.Fatal("S3 object differs from the sample video")
	}

	t.Log("Wait for the real S3 → SQS → consumer flow to mark the video ready")
	deadline := time.NewTimer(60 * time.Second)
	defer deadline.Stop()
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for status() != "ready" {
		select {
		case <-ticker.C:
		case <-deadline.C:
			t.Fatalf("Video %s did not become ready; inspect server and aws logs", upload.ID)
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		}
	}
	if !listed(t, ctx, upload.ID, title) {
		t.Fatal("Ready video is missing from the API")
	}
	details, _ := request(t, ctx, http.MethodGet, api+"/"+upload.ID, nil, nil, http.StatusOK)
	var item struct {
		PlaybackURL string `json:"playbackURL"`
	}
	check(t, json.Unmarshal(details, &item))
	if !strings.HasPrefix(item.PlaybackURL, "http://localhost:4566/"+bucket+"/"+key+"?") || len(video) < 32 {
		t.Fatal("Expected a local playback URL and at least 32 bytes")
	}
	for _, start := range []int{0, len(video) / 2} {
		span := fmt.Sprintf("%d-%d", start, start+15)
		part, h := request(t, ctx, http.MethodGet, item.PlaybackURL, nil, http.Header{"Range": {"bytes=" + span}}, http.StatusPartialContent)
		t.Log("Playback", h.Get("Content-Range"))
		if h.Get("Content-Range") != fmt.Sprintf("bytes %s/%d", span, len(video)) || !bytes.Equal(part, video[start:start+16]) {
			t.Fatalf("Wrong playback range for %s", span)
		}
	}
	t.Log("Failed videos stay hidden even when their objects exist")
	_, err = db.ExecContext(ctx, "UPDATE videos SET status='failed' WHERE public_id=$1", upload.ID)
	check(t, err)
	if listed(t, ctx, upload.ID, title) {
		t.Fatal("Failed video was listed")
	}
	details, _ = request(t, ctx, http.MethodGet, api+"/"+upload.ID, nil, nil, http.StatusOK)
	var failed struct{ Status, PlaybackURL string }
	check(t, json.Unmarshal(details, &failed))
	if failed.Status != "failed" || failed.PlaybackURL != "" {
		t.Fatal("Failed video received playback access")
	}

}

func request(t *testing.T, ctx context.Context, method, url string, body []byte, headers http.Header, statuses ...int) ([]byte, http.Header) {
	t.Helper()
	req, err := http.NewRequestWithContext(ctx, method, url, bytes.NewReader(body))
	check(t, err)
	req.Header = headers
	client := &http.Client{Timeout: 30 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	check(t, err)
	defer res.Body.Close()
	data, err := io.ReadAll(res.Body)
	check(t, err)
	for _, status := range statuses {
		if res.StatusCode == status {
			return data, res.Header
		}
	}
	t.Fatalf("%s returned HTTP %d: %s", method, res.StatusCode, data)
	return nil, nil
}

func listed(t *testing.T, ctx context.Context, id, title string) bool {
	t.Helper()
	for page := 1; ; page++ {
		url := api + "?count=100&page=" + strconv.Itoa(page)
		body, _ := request(t, ctx, http.MethodGet, url, nil, nil, http.StatusOK)
		var videos []struct{ ID, Title, Author string }
		check(t, json.Unmarshal(body, &videos))
		for _, video := range videos {
			if video.ID == id {
				if video.Title != title || video.Author != "Upload E2E" {
					t.Fatal("Listed video metadata does not match")
				}
				return true
			}
		}
		if len(videos) < 100 {
			return false
		}
	}
}

func cleanup(t *testing.T, db *sql.DB, client *s3.Client, authorID int64) {
	// A fresh context keeps cleanup usable after the test's deadline or failure.
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	// Recover keys even if POST succeeded but its response was lost.
	rows, err := db.QueryContext(ctx, "SELECT s3_key FROM videos WHERE author_id = $1", authorID)
	if err != nil {
		t.Errorf("Cleanup: find objects for author %d: %v", authorID, err)
		return
	}
	var keys []string
	for rows.Next() {
		var key string
		if err := rows.Scan(&key); err != nil {
			t.Errorf("Cleanup: %v", err)
		} else {
			keys = append(keys, key)
		}
	}
	if err := rows.Err(); err != nil {
		t.Errorf("Cleanup: %v", err)
	}
	rows.Close()
	for _, key := range keys {
		if _, err := client.DeleteObject(ctx, &s3.DeleteObjectInput{Bucket: aws.String(bucket), Key: aws.String(key)}); err != nil {
			t.Errorf("Cleanup: delete %s: %v", key, err)
		}
	}
	if _, err := db.ExecContext(ctx, "DELETE FROM users WHERE id = $1", authorID); err != nil {
		t.Errorf("Cleanup: delete author %d and its videos: %v", authorID, err)
	}
}

func containsToken(value, token string) bool {
	for _, part := range strings.Split(value, ",") {
		if strings.EqualFold(strings.TrimSpace(part), token) {
			return true
		}
	}
	return false
}

func check(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}
