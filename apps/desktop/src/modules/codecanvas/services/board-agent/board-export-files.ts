import { codecanvasReadNoteAsset } from "@/lib/tauri/codecanvas";
import { tauriInvoke } from "@/lib/tauri/runtime";
import { parseNoteAssetUri } from "../note-assets";
import type { Piece, PictureKind } from "./board-export";
import type { Print } from "./board-export-paint";
import { pageForPicture } from "./board-page-paper";
import { designAddress, inTurn, lookAt } from "./board-look";

/** What a picture of the Board needs from outside the page: a picture of each web page on it, and a place to go to. */

const PRINT_MS = 45_000;

async function decoded(address: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = address;
  await image.decode();
  return image;
}

/** A page as the browser draws it for Compare: sharp at any size. `bare`: without its paper. */
async function printPage(boardId: string, cwd: string | null, { page, box }: Piece, bare: boolean): Promise<Print> {
  const [w, h] = [Math.round(box.w), Math.round(box.h)];
  const html = await pageForPicture(page!.html, w, h, bare);
  const seen = await inTurn(async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("It took too long.")), PRINT_MS); });
    try {
      const { address } = await designAddress(boardId, `${page!.title} picture`, html, cwd);
      return await Promise.race([lookAt("board-compare-design", address, w, h, [], bare), late]);
    } finally {
      clearTimeout(timer);
    }
  });
  const urls = seen.pictures.map((blob) => URL.createObjectURL(blob));
  try {
    return { paper: bare ? null : seen.page.paper || "#ffffff", images: await Promise.all(urls.map(decoded)) };
  } finally {
    urls.forEach((url) => URL.revokeObjectURL(url));
  }
}

async function printAsset(uri: string | undefined): Promise<Print> {
  const id = uri ? parseNoteAssetUri(uri) : null;
  if (!id) throw new Error("A picture on the Board is not there any more.");
  const { asset, base64 } = await codecanvasReadNoteAsset(id);
  return { paper: null, fills: true, images: [await decoded(`data:${asset.mime || "image/png"};base64,${base64}`)] };
}

const MAX_KEPT = 12;
const kept = new Map<string, Promise<Print>>();
/** What this piece holds is the same picture until its page or its size changes. */
export const printKey = ({ page, asset, box }: Piece): string => JSON.stringify([page?.html ?? asset, Math.round(box.w), Math.round(box.h)]);

/** What stands in a piece, or null when it is only drawn. */
export function printOf(boardId: string, cwd: string | null, piece: Piece, bare: boolean): Promise<Print> | null {
  if (!piece.page && !piece.asset) return null;
  const key = `${piece.page && bare ? "bare" : ""}${printKey(piece)}`;
  const had = kept.get(key);
  if (had) return had;
  const next = piece.page ? printPage(boardId, cwd, piece, bare) : printAsset(piece.asset);
  next.catch(() => kept.delete(key));
  if (kept.size >= MAX_KEPT) kept.delete(kept.keys().next().value!);
  kept.set(key, next);
  return next;
}

export const dataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error ?? new Error("The picture could not be read."));
  reader.readAsDataURL(blob);
});

const base64 = async (blob: Blob) => {
  const url = await dataUrl(blob);
  return url.slice(url.indexOf(",") + 1);
};

/** Into Downloads. Answers with where it is. */
export const savePicture = async (name: string, kind: PictureKind, blob: Blob) => tauriInvoke<string>("board_export_save", { name, kind, dataBase64: await base64(blob) });
export const showPicture = (path: string) => tauriInvoke<void>("board_export_show", { path });

/** PNG as a picture, SVG as its text: design apps take that and make shapes of it. Native: a web view wants a fresh press, and a page can take longer than that. */
export async function copyPicture(kind: PictureKind, blob: Blob): Promise<void> {
  if (kind === "svg") await tauriInvoke("plugin:clipboard-manager|write_text", { text: await blob.text() });
  else await tauriInvoke("board_export_copy", { dataBase64: await base64(blob) });
}
