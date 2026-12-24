import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import Header from "./components/Header/header";
import { API_BASE_URL } from "./config";
import type { Video } from "./Home";

type Details = Video & { status: string; playbackURL?: string };

export default function Watch() {
    const [params] = useSearchParams();
    const id = params.get("v");
    return (
        <>
            <Header />
            <main className="watch">
                <Link to="/">← All videos</Link>
                {id ? <Player key={id} id={id} /> : <p>Missing video ID.</p>}
            </main>
        </>
    );
}

function Player({ id }: { id: string }) {
    const [video, setVideo] = useState<Details>();
    const [error, setError] = useState("");
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        const controller = new AbortController();
        async function load() {
            try {
                const response = await fetch(
                    `${API_BASE_URL}/api/v1/videos/${encodeURIComponent(id)}`,
                    { signal: controller.signal },
                );
                if ([400, 404].includes(response.status)) {
                    setError("Video not found.");
                    return;
                }
                if (!response.ok) throw new Error();
                setVideo(await response.json());
            } catch {
                if (!controller.signal.aborted) setError("Could not load this video.");
            }
        }
        load();
        return () => controller.abort();
    }, [id, attempt]);

    function retry() {
        setError("");
        setVideo(undefined);
        setAttempt((n) => n + 1);
    }

    if (error) return <p role="alert">{error} <button onClick={retry}>Retry</button></p>;
    if (!video) return <p role="status">Loading video…</p>;
    return (
        <>
            {video.playbackURL ? (
                <video
                    controls
                    playsInline
                    preload="metadata"
                    aria-label={video.title}
                    src={video.playbackURL}
                    onError={() => setError("Playback failed. The link may have expired or your browser may not support this file.")}
                />
            ) : (
                <p role="status">
                    {video.status === "failed" ? "The video file is missing from storage. Upload it again to watch it." : "Video isn’t ready yet."}
                    {" "}<button onClick={retry}>Check again</button>
                </p>
            )}
            <h2>{video.title}</h2>
            <p>{video.author} · {video.views.toLocaleString()} views</p>
        </>
    );
}
