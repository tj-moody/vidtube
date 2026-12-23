import React, { useEffect, useRef, useState } from "react";
import styles from "./videoupload.module.css";
import { API_BASE_URL } from "../../config";

type VideoUploadProps = {
    onVideoAdded: () => void;
};

interface VideoFileMeta {
    durationSec: number;
    durationFormatted: string;
    width: number;
    height: number;
    resolutionLabel: string;
    sizeFormatted: string;
    thumbnailUrl?: string;
}

interface UploadProgress {
    percent: number;
    loadedBytes: number;
    totalBytes: number;
    speedBytesPerSec: number;
    etaSec: number;
}

interface BackgroundUpload {
    id: string;
    title: string;
    thumbnailUrl?: string;
    durationFormatted?: string;
    resolutionLabel?: string;
    sizeFormatted?: string;
    status: "pending" | "processing" | "ready" | "failed";
    statusText: string;
}

const SEED_AUTHORS = [
    { id: 1, name: "Alice Johnson" },
    { id: 2, name: "Bob Martinez" },
    { id: 3, name: "Carol Nguyen" },
];

const MAX_FILE_SIZE_BYTES = 500 * 1024 * 1024; // 500 MB

function formatBytes(bytes: number): string {
    if (bytes === 0) return "0 B";
    const units = ["B", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
}

function formatDuration(seconds: number): string {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function formatETA(seconds: number): string {
    if (!Number.isFinite(seconds) || seconds <= 0) return "";
    if (seconds < 60) return `${Math.ceil(seconds)}s remaining`;
    const mins = Math.floor(seconds / 60);
    const remainingSecs = Math.ceil(seconds % 60);
    return `${mins}m ${remainingSecs}s remaining`;
}

function getResolutionLabel(width: number, height: number): string {
    const minDim = Math.min(width, height);
    if (minDim >= 2160) return "4K";
    if (minDim >= 1440) return "1440p";
    if (minDim >= 1080) return "1080p";
    if (minDim >= 720) return "720p";
    if (minDim >= 480) return "480p";
    if (minDim >= 360) return "360p";
    return `${width}x${height}`;
}

const VideoUpload: React.FC<VideoUploadProps> = ({ onVideoAdded }) => {
    // Form input states
    const [title, setTitle] = useState("");
    const [description, setDescription] = useState("");
    const [authorOption, setAuthorOption] = useState<string>("1");
    const [customAuthorID, setCustomAuthorID] = useState<string>("");
    const [file, setFile] = useState<File | null>(null);
    const [videoMeta, setVideoMeta] = useState<VideoFileMeta | null>(null);

    // Active upload state (XHR PUT in progress)
    const [isUploading, setIsUploading] = useState(false);
    const [uploadProgress, setUploadProgress] = useState<UploadProgress>({
        percent: 0,
        loadedBytes: 0,
        totalBytes: 0,
        speedBytesPerSec: 0,
        etaSec: 0,
    });
    const [uploadError, setUploadError] = useState("");

    // Decoupled background processing uploads (Direction C)
    const [backgroundUploads, setBackgroundUploads] = useState<BackgroundUpload[]>([]);

    const fileInputRef = useRef<HTMLInputElement>(null);
    const xhrRef = useRef<XMLHttpRequest | null>(null);
    const objectUrlRef = useRef<string | null>(null);
    const activePollTimersRef = useRef<Map<string, number>>(new Map());

    // Clean up temporary object URLs and timers on unmount
    useEffect(() => {
        const timers = activePollTimersRef.current;
        return () => {
            if (objectUrlRef.current) {
                URL.revokeObjectURL(objectUrlRef.current);
            }
            if (xhrRef.current) {
                xhrRef.current.abort();
            }
            timers.forEach((timerId) => window.clearTimeout(timerId));
            timers.clear();
        };
    }, []);

    // Extract video dimensions, duration, and frame thumbnail client-side
    const handleFileSelected = (selectedFile: File | null) => {
        if (objectUrlRef.current) {
            URL.revokeObjectURL(objectUrlRef.current);
            objectUrlRef.current = null;
        }

        if (!selectedFile) {
            setFile(null);
            setVideoMeta(null);
            return;
        }

        if (selectedFile.size === 0) {
            alert("The selected video file is empty.");
            return;
        }

        if (selectedFile.size > MAX_FILE_SIZE_BYTES) {
            alert(
                `Video exceeds maximum allowed size of ${formatBytes(MAX_FILE_SIZE_BYTES)}. Selected: ${formatBytes(selectedFile.size)}`,
            );
            return;
        }

        if (!selectedFile.name.toLowerCase().endsWith(".mp4") && selectedFile.type !== "video/mp4") {
            alert("Only MP4 videos (.mp4) are currently supported.");
            return;
        }

        setFile(selectedFile);
        if (!title.trim()) {
            const nameWithoutExt = selectedFile.name.replace(/\.[^/.]+$/, "");
            setTitle(nameWithoutExt);
        }

        const objectUrl = URL.createObjectURL(selectedFile);
        objectUrlRef.current = objectUrl;

        const video = document.createElement("video");
        video.preload = "metadata";
        video.src = objectUrl;
        video.muted = true;
        video.playsInline = true;

        video.onloadedmetadata = () => {
            const duration = video.duration || 0;
            video.currentTime = Math.min(1, duration * 0.25);
        };

        video.onseeked = () => {
            let thumbUrl: string | undefined;
            try {
                const canvas = document.createElement("canvas");
                canvas.width = Math.min(video.videoWidth, 640);
                canvas.height = Math.round(
                    (canvas.width / (video.videoWidth || 1)) * (video.videoHeight || 1),
                );
                const ctx = canvas.getContext("2d");
                if (ctx) {
                    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                    thumbUrl = canvas.toDataURL("image/jpeg", 0.8);
                }
            } catch {
                // Canvas read fallback
            }

            setVideoMeta({
                durationSec: video.duration,
                durationFormatted: formatDuration(video.duration),
                width: video.videoWidth,
                height: video.videoHeight,
                resolutionLabel: getResolutionLabel(video.videoWidth, video.videoHeight),
                sizeFormatted: formatBytes(selectedFile.size),
                thumbnailUrl: thumbUrl,
            });
        };

        video.onerror = () => {
            setVideoMeta({
                durationSec: 0,
                durationFormatted: "--:--",
                width: 0,
                height: 0,
                resolutionLabel: "MP4",
                sizeFormatted: formatBytes(selectedFile.size),
            });
        };
    };

    const getResolvedAuthorID = (): number => {
        if (authorOption === "custom") {
            return Number(customAuthorID);
        }
        return Number(authorOption);
    };

    // Cancel in-flight XHR upload
    const handleCancelUpload = () => {
        if (xhrRef.current) {
            xhrRef.current.abort();
            xhrRef.current = null;
        }
        setIsUploading(false);
        setUploadProgress({
            percent: 0,
            loadedBytes: 0,
            totalBytes: 0,
            speedBytesPerSec: 0,
            etaSec: 0,
        });
    };

    const resetForm = () => {
        setTitle("");
        setDescription("");
        setFile(null);
        setVideoMeta(null);
        setUploadError("");
        if (fileInputRef.current) {
            fileInputRef.current.value = "";
        }
        if (objectUrlRef.current) {
            URL.revokeObjectURL(objectUrlRef.current);
            objectUrlRef.current = null;
        }
    };

    // Exponential backoff polling on GET /api/v1/videos/{id}
    const startExponentialBackoffPoll = (videoID: string) => {
        let delayMs = 1000;
        const maxDelayMs = 8000;
        const factor = 1.5;
        const startTime = Date.now();
        const timeoutMs = 90000; // 90 second budget

        const poll = async () => {
            // Check timeout
            if (Date.now() - startTime > timeoutMs) {
                setBackgroundUploads((prev) =>
                    prev.map((item) =>
                        item.id === videoID
                            ? {
                                  ...item,
                                  status: "ready",
                                  statusText: "Processing timeout: video will appear when ready.",
                              }
                            : item,
                    ),
                );
                activePollTimersRef.current.delete(videoID);
                onVideoAdded();
                return;
            }

            try {
                const res = await fetch(`${API_BASE_URL}/api/v1/videos/${videoID}`);
                if (res.ok) {
                    const video = await res.json();

                    if (video.status === "ready") {
                        setBackgroundUploads((prev) =>
                            prev.map((item) =>
                                item.id === videoID
                                    ? { ...item, status: "ready", statusText: "Ready in feed!" }
                                    : item,
                            ),
                        );
                        activePollTimersRef.current.delete(videoID);
                        onVideoAdded();
                        return;
                    }

                    if (video.status === "failed") {
                        setBackgroundUploads((prev) =>
                            prev.map((item) =>
                                item.id === videoID
                                    ? {
                                          ...item,
                                          status: "failed",
                                          statusText: "Processing failed on server.",
                                      }
                                    : item,
                            ),
                        );
                        activePollTimersRef.current.delete(videoID);
                        return;
                    }

                    if (video.status === "processing") {
                        setBackgroundUploads((prev) =>
                            prev.map((item) =>
                                item.id === videoID
                                    ? {
                                          ...item,
                                          status: "processing",
                                          statusText: "Ingesting and processing video...",
                                      }
                                    : item,
                            ),
                        );
                    }
                }
            } catch {
                // Transient network error; retry under backoff
            }

            // Schedule next poll with backoff and +/- 20% jitter
            const jitter = (Math.random() * 0.4 - 0.2) * delayMs;
            const nextDelay = Math.min(maxDelayMs, Math.max(500, delayMs * factor + jitter));
            delayMs = Math.min(maxDelayMs, delayMs * factor);

            const timerId = window.setTimeout(poll, nextDelay);
            activePollTimersRef.current.set(videoID, timerId);
        };

        const initialTimer = window.setTimeout(poll, delayMs);
        activePollTimersRef.current.set(videoID, initialTimer);
    };

    const dismissBackgroundUpload = (videoID: string) => {
        const timerId = activePollTimersRef.current.get(videoID);
        if (timerId) {
            window.clearTimeout(timerId);
            activePollTimersRef.current.delete(videoID);
        }
        setBackgroundUploads((prev) => prev.filter((item) => item.id !== videoID));
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (isUploading) return;

        const trimmedTitle = title.trim();
        if (!trimmedTitle) {
            alert("Please enter a video title");
            return;
        }

        const authorID = getResolvedAuthorID();
        if (!Number.isInteger(authorID) || authorID <= 0) {
            alert("Please select or enter a valid author ID");
            return;
        }

        if (!file) {
            alert("Please select an MP4 video file to upload");
            return;
        }

        setUploadError("");
        setIsUploading(true);
        setUploadProgress({
            percent: 0,
            loadedBytes: 0,
            totalBytes: file.size,
            speedBytesPerSec: 0,
            etaSec: 0,
        });

        const capturedMeta = videoMeta;

        try {
            // Step 1: Request S3 presigned PUT URL
            const initResponse = await fetch(`${API_BASE_URL}/api/v1/videos`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    title: trimmedTitle,
                    description: description.trim(),
                    authorID: authorID,
                }),
            });

            if (!initResponse.ok) {
                const errorData = await initResponse.text();
                throw new Error(errorData || `Server error (HTTP ${initResponse.status})`);
            }

            const data = await initResponse.json();
            if (!data.uploadURL || typeof data.uploadURL !== "string") {
                throw new Error("Server did not return a valid presigned upload URL");
            }

            const videoID = data.id;

            // Step 2: XHR PUT direct to S3 with live progress
            await new Promise<void>((resolve, reject) => {
                const xhr = new XMLHttpRequest();
                xhrRef.current = xhr;

                let lastLoaded = 0;
                let lastTime = performance.now();

                xhr.upload.onprogress = (event) => {
                    if (event.lengthComputable) {
                        const now = performance.now();
                        const timeDiff = (now - lastTime) / 1000;
                        let speed = 0;

                        if (timeDiff >= 0.25) {
                            speed = (event.loaded - lastLoaded) / timeDiff;
                            lastLoaded = event.loaded;
                            lastTime = now;
                        }

                        const remainingBytes = event.total - event.loaded;
                        const eta = speed > 0 ? remainingBytes / speed : 0;
                        const percent = Math.min(
                            100,
                            Math.round((event.loaded / event.total) * 100),
                        );

                        setUploadProgress({
                            percent,
                            loadedBytes: event.loaded,
                            totalBytes: event.total,
                            speedBytesPerSec: speed,
                            etaSec: eta,
                        });
                    }
                };

                xhr.onload = () => {
                    if (xhr.status >= 200 && xhr.status < 300) {
                        resolve();
                    } else {
                        reject(
                            new Error(
                                `S3 upload failed with HTTP status ${xhr.status}: ${xhr.statusText}`,
                            ),
                        );
                    }
                };

                xhr.onerror = () => reject(new Error("Network error during direct S3 video upload"));
                xhr.onabort = () => reject(new Error("Upload cancelled by user"));

                xhr.open("PUT", data.uploadURL);
                xhr.setRequestHeader("Content-Type", "video/mp4");
                xhr.send(file);
            });

            // Step 3 (Direction C): Upload complete! Decouple form and start background processing
            setIsUploading(false);
            const newUpload: BackgroundUpload = {
                id: videoID,
                title: trimmedTitle,
                thumbnailUrl: capturedMeta?.thumbnailUrl,
                durationFormatted: capturedMeta?.durationFormatted,
                resolutionLabel: capturedMeta?.resolutionLabel,
                sizeFormatted: capturedMeta?.sizeFormatted,
                status: "pending",
                statusText: "Uploaded to S3. Queued for ingest...",
            };

            setBackgroundUploads((prev) => [newUpload, ...prev]);
            resetForm();

            // Start targeted exponential backoff polling on GET /api/v1/videos/{id}
            startExponentialBackoffPoll(videoID);
        } catch (err: unknown) {
            setIsUploading(false);
            const msg = err instanceof Error ? err.message : "Upload encountered an error";
            if (!msg.includes("cancelled")) {
                setUploadError(msg);
            }
        }
    };

    return (
        <div className={styles.upload_container}>
            <div className={styles.header_row}>
                <h2>Upload Video</h2>
            </div>

            {/* Error Banner during active upload */}
            {uploadError && (
                <div className={styles.error_banner}>
                    <p className={styles.error_title}>Upload Failed</p>
                    <p className={styles.error_text}>{uploadError}</p>
                    <button
                        type="button"
                        onClick={() => setUploadError("")}
                        className={styles.retry_button}
                    >
                        Dismiss
                    </button>
                </div>
            )}

            {/* Decoupled Background Processing Tasks (Direction C) */}
            {backgroundUploads.length > 0 && (
                <div className={styles.background_tasks_container}>
                    {backgroundUploads.map((item) => (
                        <div
                            key={item.id}
                            className={`${styles.background_card} ${
                                item.status === "ready"
                                    ? styles.card_ready
                                    : item.status === "failed"
                                      ? styles.card_failed
                                      : styles.card_processing
                            }`}
                        >
                            {item.thumbnailUrl ? (
                                <img
                                    src={item.thumbnailUrl}
                                    alt={item.title}
                                    className={styles.background_thumb}
                                />
                            ) : (
                                <div className={styles.background_placeholder}>MP4</div>
                            )}

                            <div className={styles.background_info}>
                                <div className={styles.background_title_row}>
                                    <span className={styles.background_title}>{item.title}</span>
                                    <button
                                        type="button"
                                        onClick={() => dismissBackgroundUpload(item.id)}
                                        className={styles.dismiss_button}
                                        title="Dismiss notification"
                                    >
                                        ✕
                                    </button>
                                </div>

                                <div className={styles.background_status_row}>
                                    {item.status === "ready" ? (
                                        <span className={styles.status_ready_pill}>✓ Ready</span>
                                    ) : item.status === "failed" ? (
                                        <span className={styles.status_failed_pill}>✕ Failed</span>
                                    ) : (
                                        <div className={styles.status_loading_group}>
                                            <div className={styles.small_spinner} />
                                            <span>Processing</span>
                                        </div>
                                    )}
                                    <span className={styles.status_message}>{item.statusText}</span>
                                </div>

                                {item.resolutionLabel && (
                                    <div className={styles.meta_badge}>
                                        {item.resolutionLabel} • {item.durationFormatted} • {item.sizeFormatted}
                                    </div>
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            )}

            {/* Active In-Flight Upload View (Suspense while sending bytes to S3) */}
            {isUploading ? (
                <div className={styles.progress_view}>
                    <div className={styles.progress_header}>
                        <span className={styles.progress_title}>Uploading "{title}"</span>
                        <span className={styles.progress_percentage}>
                            {uploadProgress.percent}%
                        </span>
                    </div>

                    <div className={styles.progress_bar_track}>
                        <div
                            className={styles.progress_bar_fill}
                            style={{ width: `${uploadProgress.percent}%` }}
                        />
                    </div>

                    <div className={styles.progress_stats}>
                        <span>
                            {formatBytes(uploadProgress.loadedBytes)} / {formatBytes(uploadProgress.totalBytes)}
                        </span>
                        {uploadProgress.speedBytesPerSec > 0 && (
                            <span>{formatBytes(uploadProgress.speedBytesPerSec)}/s</span>
                        )}
                        {uploadProgress.etaSec > 0 && (
                            <span>{formatETA(uploadProgress.etaSec)}</span>
                        )}
                    </div>

                    <button
                        type="button"
                        onClick={handleCancelUpload}
                        className={styles.cancel_button}
                    >
                        Cancel Upload
                    </button>
                </div>
            ) : (
                /* Main Upload Form (Immediately unlocked for the next upload!) */
                <form onSubmit={handleSubmit} className={styles.upload_form}>
                    <div className={styles.form_group}>
                        <label htmlFor="videoFile">Select MP4 Video *</label>
                        <input
                            ref={fileInputRef}
                            id="videoFile"
                            type="file"
                            accept=".mp4,video/mp4"
                            onChange={(e) => handleFileSelected(e.target.files?.[0] ?? null)}
                            className={styles.file_input}
                        />
                    </div>

                    {videoMeta && file && (
                        <div className={styles.preview_card}>
                            {videoMeta.thumbnailUrl ? (
                                <img
                                    src={videoMeta.thumbnailUrl}
                                    alt="Video preview frame"
                                    className={styles.preview_thumb}
                                />
                            ) : (
                                <div className={styles.preview_placeholder}>MP4</div>
                            )}
                            <div className={styles.preview_info}>
                                <div className={styles.preview_filename}>{file.name}</div>
                                <div className={styles.meta_badge}>
                                    {videoMeta.resolutionLabel} • {videoMeta.durationFormatted} • {videoMeta.sizeFormatted}
                                </div>
                            </div>
                        </div>
                    )}

                    <div className={styles.form_group}>
                        <label htmlFor="title">Video Title *</label>
                        <input
                            id="title"
                            type="text"
                            maxLength={100}
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                            placeholder="Add a title that describes your video"
                            className={styles.input}
                            required
                        />
                    </div>

                    <div className={styles.form_group}>
                        <label htmlFor="description">Description (optional)</label>
                        <textarea
                            id="description"
                            rows={3}
                            maxLength={1000}
                            value={description}
                            onChange={(e) => setDescription(e.target.value)}
                            placeholder="Tell viewers about your video"
                            className={styles.textarea}
                        />
                    </div>

                    <div className={styles.form_group}>
                        <label htmlFor="authorSelect">Author / Channel *</label>
                        <select
                            id="authorSelect"
                            value={authorOption}
                            onChange={(e) => setAuthorOption(e.target.value)}
                            className={styles.select}
                        >
                            {SEED_AUTHORS.map((author) => (
                                <option key={author.id} value={author.id.toString()}>
                                    {author.name} (ID: {author.id})
                                </option>
                            ))}
                            <option value="custom">Enter custom Author ID...</option>
                        </select>
                    </div>

                    {authorOption === "custom" && (
                        <div className={styles.form_group}>
                            <label htmlFor="customAuthorID">Custom Author ID *</label>
                            <input
                                id="customAuthorID"
                                type="number"
                                min="1"
                                value={customAuthorID}
                                onChange={(e) => setCustomAuthorID(e.target.value)}
                                placeholder="Enter numeric user ID"
                                className={styles.input}
                                required
                            />
                        </div>
                    )}

                    <button
                        type="submit"
                        className={styles.submit_button}
                        disabled={!file || !title.trim()}
                    >
                        Upload Video
                    </button>
                </form>
            )}
        </div>
    );
};

export default VideoUpload;
