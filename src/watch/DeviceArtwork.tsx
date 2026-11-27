import { useEffect, useRef, useState } from "react";
import type { Device } from "../../shared/scene.ts";
import { applyForerunnerWhitestone } from "./forerunner-whitestone.ts";
import { removePreviewBackground } from "./preview-background.ts";
import { applyPreviewStrap, type PreviewStrap } from "./preview-strap.ts";

export function DeviceArtwork({ device, image, strap, onReady }: {
    device: Device; image: string; strap: PreviewStrap; onReady: (image: string) => void;
}) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [baseArtwork, setBaseArtwork] = useState<ImageData>();

    useEffect(() => {
        let cancelled = false;
        const source = new Image();
        source.onload = () => {
            const canvas = canvasRef.current;
            if (cancelled || !canvas) return;
            canvas.width = source.naturalWidth;
            canvas.height = source.naturalHeight;
            const context = canvas.getContext("2d");
            if (!context) return;
            context.drawImage(source, 0, 0);
            const artwork = context.getImageData(0, 0, canvas.width, canvas.height);
            removePreviewBackground(artwork.data, canvas.width, canvas.height);
            if (device === "fr165m") applyForerunnerWhitestone(artwork.data, canvas.width, canvas.height);
            setBaseArtwork(artwork);
        };
        source.src = image;
        return () => { cancelled = true; };
    }, [device, image]);

    useEffect(() => {
        const context = canvasRef.current?.getContext("2d");
        if (!context || !baseArtwork) return;
        const { data, width, height } = baseArtwork;
        const artwork = new ImageData(new Uint8ClampedArray(data), width, height);
        applyPreviewStrap(artwork.data, width, height, device, strap);
        context.putImageData(artwork, 0, 0);
        onReady(image);
    }, [baseArtwork, device, image, onReady, strap]);
    return <canvas ref={canvasRef} className="watch-device-artwork" aria-hidden="true" />;
}
