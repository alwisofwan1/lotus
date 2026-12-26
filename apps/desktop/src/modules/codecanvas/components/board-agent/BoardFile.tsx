"use client";
import { X } from "lucide-react";
import { formatBytes } from "@/modules/chat/domain/attachments";
import type { Attachment } from "@/modules/chat/domain/thread-event";
import { usePreview } from "@/modules/chat/ui/attachment-preview";

const KIND: Record<string, string> = { pdf: "pdf", doc: "text", docx: "text", csv: "sheet", tsv: "sheet", xls: "sheet", xlsx: "sheet" };

/** A file in the composer or in a sent message: a picture of an image, a coloured sheet for a document. */
export function BoardFile({ file, problem = null, onRemove }: { file: Attachment; problem?: string | null; onRemove?: () => void }) {
  const image = file.kind === "image" && !problem;
  const preview = usePreview(file.path, image);
  const extension = file.name.includes(".") ? file.name.split(".").at(-1)!.toLowerCase() : "";
  return (
    <div className="board-file" data-problem={problem ? true : undefined} title={file.path}>
      {image && preview
        // eslint-disable-next-line @next/next/no-img-element -- a local data URL, nothing for next/image to optimise
        ? <img src={preview} alt="" decoding="async" />
        : <span className="board-file-sheet" data-kind={KIND[extension]} aria-hidden="true">{extension.slice(0, 4).toUpperCase()}</span>}
      <span className="board-file-words">
        <b>{file.name}</b>
        <small>{problem ?? formatBytes(file.sizeBytes)}</small>
      </span>
      {onRemove ? <button type="button" aria-label={`Remove ${file.name}`} onClick={onRemove}><X size={12} /></button> : null}
    </div>
  );
}
