package v1

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"vidtube/db"

	"github.com/google/uuid"
)

type mockStore struct {
	videos map[uuid.UUID]*db.Video
	err    error
}

func (m *mockStore) GetVideos(pageSize, pageNumber int) ([]db.Video, error) {
	return nil, nil
}

func (m *mockStore) UploadVideo(publicID uuid.UUID, title string, authorID int64, s3Key string) (int64, error) {
	return 1, nil
}

func (m *mockStore) GetVideo(publicID uuid.UUID) (*db.Video, error) {
	if m.err != nil {
		return nil, m.err
	}
	return m.videos[publicID], nil
}

func TestVideoItemHandler(t *testing.T) {
	validID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	missingID := uuid.MustParse("22222222-2222-2222-2222-222222222222")

	store := &mockStore{
		videos: map[uuid.UUID]*db.Video{
			validID: {
				PublicID: validID.String(),
				Title:    "Test Video",
				Author:   "Alice Johnson",
				Views:    10,
				Status:   "pending",
			},
		},
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v1/videos/{id}", NewVideoItemHandler(store))

	t.Run("returns 200 and video for existing ID", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/videos/"+validID.String(), nil)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("expected status 200, got %d", rec.Code)
		}

		var resp db.Video
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatalf("failed to decode response: %v", err)
		}

		if resp.PublicID != validID.String() || resp.Title != "Test Video" || resp.Status != "pending" {
			t.Fatalf("unexpected video data: %+v", resp)
		}
	})

	t.Run("returns 404 for non-existent video", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/videos/"+missingID.String(), nil)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)

		if rec.Code != http.StatusNotFound {
			t.Fatalf("expected status 404, got %d", rec.Code)
		}
	})

	t.Run("returns 400 for invalid UUID format", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/videos/not-a-valid-uuid", nil)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)

		if rec.Code != http.StatusBadRequest {
			t.Fatalf("expected status 400, got %d", rec.Code)
		}
	})

	t.Run("returns 500 when store fails", func(t *testing.T) {
		errorStore := &mockStore{err: errors.New("db error")}
		errorMux := http.NewServeMux()
		errorMux.HandleFunc("GET /api/v1/videos/{id}", NewVideoItemHandler(errorStore))

		req := httptest.NewRequest(http.MethodGet, "/api/v1/videos/"+validID.String(), nil)
		rec := httptest.NewRecorder()
		errorMux.ServeHTTP(rec, req)

		if rec.Code != http.StatusInternalServerError {
			t.Fatalf("expected status 500, got %d", rec.Code)
		}
	})
}
