package main

import (
	"net/http/httptest"
	"testing"

	v1 "vidtube/routes/v1"
)

func TestVideoRoutes(t *testing.T) {
	handler := routes(v1.VideoHandler{})
	for _, tc := range []struct {
		method, path string
		want         int
	}{
		{"OPTIONS", "/api/v1/videos", 200},
		{"OPTIONS", "/api/v1/videos/123", 200},
		{"DELETE", "/api/v1/videos", 405},
		{"POST", "/api/v1/videos/123", 405},
		{"GET", "/api/v1/videos/invalid", 400},
		{"POST", "/api/v1/videos", 400},
	} {
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, httptest.NewRequest(tc.method, tc.path, nil))
		if rec.Code != tc.want || rec.Header().Get("Access-Control-Allow-Origin") != "*" {
			t.Errorf("%s %s: got %d and headers %v", tc.method, tc.path, rec.Code, rec.Header())
		}
	}
}
