import { useEffect, useRef } from "react";
import {
  STATIONERY_COLOURS,
  stationeryDetailsLine,
  validLogoPixels,
  type Stationery,
} from "@workspace/valo-core/sales";

export const STATIONERY_COLOUR_LABELS: Record<Stationery["colour"], string> = {
  forest: "Forest",
  ink: "Ink",
  navy: "Navy",
  plum: "Plum",
  terracotta: "Terracotta",
  teal: "Teal",
};

export const STATIONERY_LAYOUT_LABELS: Record<Stationery["layout"], string> = {
  classic: "Classic rule",
  band: "Colour band",
  letterhead: "Centred letterhead",
};

export async function readLogo(file: File): Promise<string> {
  const mime = file.type.toLowerCase();
  if (
    file.size > 2 * 1024 * 1024 ||
    (mime !== "" && !["image/png", "image/jpeg", "image/jpg", "image/webp"].includes(mime))
  )
    throw Error("INVALID_LOGO");
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (!(
    (head[0] === 137 && head[1] === 80 && head[2] === 78 && head[3] === 71) ||
    (head[0] === 255 && head[1] === 216 && head[2] === 255) ||
    (String.fromCharCode(...head.slice(0, 4)) === "RIFF" &&
      String.fromCharCode(...head.slice(8, 12)) === "WEBP")
  ))
    throw Error("INVALID_LOGO");
  const image = await createImageBitmap(file);
  try {
    if (!image.width || !image.height || image.width > 4096 || image.height > 4096)
      throw Error("INVALID_LOGO_SIZE");
    const canvas = document.createElement("canvas");
    canvas.width = 72;
    canvas.height = 72;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("LOGO_CANVAS_UNAVAILABLE");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, 72, 72);
    const scale = 72 / Math.max(image.width, image.height);
    const w = image.width * scale,
      h = image.height * scale;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, (72 - w) / 2, (72 - h) / 2, w, h);
    const data = ctx.getImageData(0, 0, 72, 72).data;
    let raw = "";
    for (let i = 0; i < data.length; i += 4) raw += String.fromCharCode(data[i]!, data[i + 1]!, data[i + 2]!);
    return btoa(raw);
  } finally {
    image.close();
  }
}
export function Logo({
  pixels,
  className = "h-14 w-14",
  label = "Business logo",
}: {
  pixels: string;
  className?: string;
  label?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx || !validLogoPixels(pixels)) return;
    const image = ctx.createImageData(72, 72),
      raw = atob(pixels);
    for (let i = 0, j = 0; i < raw.length; i += 3, j += 4) {
      image.data[j] = raw.charCodeAt(i);
      image.data[j + 1] = raw.charCodeAt(i + 1);
      image.data[j + 2] = raw.charCodeAt(i + 2);
      image.data[j + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
  }, [pixels]);
  return <canvas width={72} height={72} ref={ref} className={className} role="img" aria-label={label} />;
}
export function Letterhead({ style }: { style: Stationery }) {
  const ink = "#" + STATIONERY_COLOURS[style.colour];
  const heading = style.heading.trim();
  const address = style.address.trim();
  const details = stationeryDetailsLine(style);
  if (!style.logoRgb && !heading && !address && !details) return null;
  return (
    <div
      data-testid="letterhead-preview"
      style={{
        borderColor: ink,
        ...(style.layout === "band"
          ? { color: "white", background: ink, printColorAdjust: "exact" }
          : { color: ink }),
      }}
      className={
        "mt-5 flex break-inside-avoid flex-col gap-2 border-b-2 p-3 [overflow-wrap:anywhere] " +
        (style.layout === "letterhead" ? "items-center text-center" : "items-start")
      }
    >
      {style.logoRgb && (
        <Logo
          pixels={style.logoRgb}
          className={style.layout === "band" ? "h-14 w-14 rounded-md bg-white p-1" : "h-14 w-14"}
        />
      )}
      {heading && <p className="font-display text-2xl leading-snug">{heading}</p>}
      {address && <p className="whitespace-pre-line text-sm">{address}</p>}
      {details && <p className="text-xs opacity-90">{details}</p>}
    </div>
  );
}
