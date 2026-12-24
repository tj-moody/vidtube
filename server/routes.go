package main

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"os"

	v1 "vidtube/routes/v1"
)

var apiIndex = map[string]string{
	"GET /api/v1/videos":      "list ready videos (query: count, page)",
	"POST /api/v1/videos":     "start an upload and get a presigned PUT URL",
	"GET /api/v1/videos/{id}": "get video status, details and playback URL when ready",
}

func handleAPIIndex(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(apiIndex)
}

func enableCORS(w http.ResponseWriter) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Origin, Accept, token")

	w.Header().Set("Vary", "Origin")
	w.Header().Set("Vary", "Access-Control-Request-Method")
	w.Header().Set("Vary", "Access-Control-Request-Headers")
}

func routes(videos v1.VideoHandler) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v1", handleAPIIndex)
	mux.HandleFunc("GET /api/v1/videos", videos.ListVideos)
	mux.HandleFunc("GET /api/v1/videos/{id}", videos.GetVideo)
	mux.HandleFunc("POST /api/v1/videos", videos.StartUpload)
	return withCORS(mux)
}

func withCORS(handler http.Handler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		enableCORS(w)
		slog.Info("request", "method", r.Method, "path", r.URL.Path, "body", r.Body)
		slog.Debug("", "head", r.Header)
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusOK)
			return
		}
		handler.ServeHTTP(w, r)
	}
}

func getPort() string {
	port := os.Getenv("PORT")
	if port == "" {
		slog.Warn("$PORT not found... defaulting to 8080")
		port = "8080"
	} else {
		slog.Info("$PORT found... assigned " + port)
	}
	return port
}
