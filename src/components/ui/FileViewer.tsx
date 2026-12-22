"use client";

import { downloadUrl } from "./download";
import { IconDownload, IconX } from "./icons";
import { Modal } from "./overlay";

// View (PDF/image) and download links for stored files, served only through /api/files/[id].

export type ViewableFile = { id: string; name: string; mime: string };

export const canView = (f: { mime: string }) => f.mime === "application/pdf" || f.mime.startsWith("image/");
export const downloadFile = (id: string) => downloadUrl(`/api/files/${id}?download=1`);

/** The reader: the whole window, with Back on the left and Download and Close on the right; Escape closes it too. */
export function FileViewer({ file, onClose }: { file: ViewableFile; onClose: () => void }) {
  return (
    <Modal size="reader" onClose={onClose} labelledBy="rd-name">
      <div className="rd-head">
        <button className="back-btn rd-back" type="button" onClick={onClose}>
          <span className="back-arrow" aria-hidden="true">←</span> Back
        </button>
        <h2 id="rd-name" className="rd-name" title={file.name}>
          {file.name}
        </h2>
        <button className="btn-ghost rd-btn" type="button" onClick={() => downloadFile(file.id)}>
          <IconDownload /> Download
        </button>
        <button className="icon-btn rd-close" type="button" onClick={onClose} aria-label="Close">
          <IconX />
        </button>
      </div>
      <div className="viewer">
        {file.mime === "application/pdf" ? (
          <iframe className="pdf-frame" src={`/api/files/${file.id}`} title={file.name} />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/api/files/${file.id}`} alt={file.name} />
        )}
      </div>
    </Modal>
  );
}
