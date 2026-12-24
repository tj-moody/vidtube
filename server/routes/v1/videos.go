package v1

import (
	"context"
	"encoding/json"
	"fmt"
	uuid "github.com/google/uuid"
	"log/slog"
	"net/http"
	"strconv"
	"time"
	"vidtube/db"
)

type VideoUploadRequest struct {
	URL         string `json:"url"`
	Title       string `json:"title"`
	Description string `json:"description,omitempty"`
	AuthorID    int64  `json:"authorID"`
}

type VideoStore interface {
	GetVideos(ctx context.Context, pageSize, pageNumber int) ([]db.Video, error)
	GetVideo(ctx context.Context, publicID uuid.UUID) (*db.Video, error)
	CreatePendingVideo(publicID uuid.UUID, title string, authorID int64, s3Key string) (int64, error)
}

type Presigner interface {
	GeneratePlaybackURL(ctx context.Context, key string) (string, error)
	GeneratePresignedUploadURL(ctx context.Context, key string, expires time.Duration) (string, error)
}

type VideoHandler struct {
	Store     VideoStore
	Presigner Presigner
}

// GetVideo returns status for upload polling and a playback URL for ready videos.
func (h VideoHandler) GetVideo(w http.ResponseWriter, r *http.Request) {
	idStr := r.PathValue("id")
	publicID, err := uuid.Parse(idStr)
	if err != nil {
		http.Error(w, "Invalid video ID format", http.StatusBadRequest)
		return
	}

	video, err := h.Store.GetVideo(r.Context(), publicID)
	if err != nil {
		slog.Error("failed to retrieve video", "id", idStr, "error", err)
		http.Error(w, "Video data unavailable", http.StatusInternalServerError)
		return
	}

	if video == nil {
		http.Error(w, "Video not found", http.StatusNotFound)
		return
	}

	w.Header().Set("Cache-Control", "no-store")
	var playbackURL string
	if video.Status == "ready" {
		playbackURL, err = h.Presigner.GeneratePlaybackURL(r.Context(), video.S3Key)
		if err != nil {
			http.Error(w, "Playback unavailable", http.StatusInternalServerError)
			return
		}
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(struct {
		*db.Video
		PlaybackURL string `json:"playbackURL,omitempty"`
	}{video, playbackURL})
}

// StartUpload creates a pending record and authorizes a direct upload to S3.
func (h VideoHandler) StartUpload(w http.ResponseWriter, r *http.Request) {
	var req VideoUploadRequest

	err := json.NewDecoder(r.Body).Decode(&req)
	if err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}

	if req.Title == "" {
		http.Error(w, "Title is required", http.StatusBadRequest)
		return
	}

	if req.AuthorID == 0 {
		http.Error(w, "Author is required", http.StatusBadRequest)
		return
	}

	videoID, err := uuid.NewV7() // or uuid.New() for random v4
	if err != nil {
		http.Error(w, "Failed to generate video id", http.StatusInternalServerError)
		return
	}
	s3Key := fmt.Sprintf("videos/%s/original.mp4", videoID)
	uploadURL, err := h.Presigner.GeneratePresignedUploadURL(r.Context(), s3Key, 15*time.Minute)
	if err != nil {
		slog.Error("failed to generate presigned url", "error", err)
		http.Error(w, "Failed to generate upload url", http.StatusInternalServerError)
		return
	}

	if _, err := h.Store.CreatePendingVideo(videoID, req.Title, req.AuthorID, s3Key); err != nil {
		slog.Error("failed to add video", "error", err)
		http.Error(w, "failed to add video: ", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(map[string]string{
		"message":   "Video added successfully",
		"id":        videoID.String(),
		"uploadURL": uploadURL,
	})
}

// GET /api/v1/videos
func (h VideoHandler) ListVideos(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	countStr := r.URL.Query().Get("count")
	pageStr := r.URL.Query().Get("page")

	count, err := strconv.Atoi(countStr)
	if err != nil {
		http.Error(w, "Invalid `count`: "+countStr, http.StatusBadRequest)
	}
	if count <= 0 {
		count = 10
	}

	page, err := strconv.Atoi(pageStr)
	if err != nil {
		http.Error(w, "Invalid `page`: "+pageStr, http.StatusBadRequest)
	}
	if page < 1 {
		page = 1
	}

	videos, err := h.Store.GetVideos(r.Context(), count, page)
	if err != nil {
		http.Error(w, "Video data unavailable", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	json.NewEncoder(w).Encode(videos)
}
