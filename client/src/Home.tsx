import { useState, useEffect } from "react";
import Header from "./components/Header/header";
import VideoPane from "./components/VideoPane/videopane";
import VideoUpload from "./components/VideoUpload/videoupload";
import styles from "./vidtube.module.css";
import { API_BASE_URL } from "./config";

export type Video = {
    id: string;
    title: string;
    author: string;
    views: string;
};

const Vidtube = () => {
    const [videos, setVideos] = useState<Video[]>([]);
    const [isLoading, setIsLoading] = useState(true);

    const loadVideos = async () => {
        try {
            setIsLoading(true);
            const response = await fetch(
                `${API_BASE_URL}/api/v1/videos?page=1&count=20`,
            );
            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }
            const data = await response.json();
            if (Array.isArray(data)) {
                setVideos(data);
            }
        } catch (error) {
            console.error(`Error fetching videos from ${API_BASE_URL}: `, error);
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        loadVideos();
    }, []);

    return (
        <>
            <Header />
            <VideoUpload onVideoAdded={() => loadVideos()} />
            <div className={styles.video_grid}>
                {videos.map((video) => (
                    <VideoPane key={video.id} video={video} />
                ))}
            </div>
            {videos.length === 0 && !isLoading && (
                <div
                    style={{
                        textAlign: "center",
                        color: "#888",
                        margin: "3rem 1rem",
                        fontSize: "1.1rem",
                    }}
                >
                    No ready videos yet. Select and upload a video above!
                </div>
            )}
        </>
    );
};

export default Vidtube;
