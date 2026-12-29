import { validateMediaUploadFile } from "@scaffold/core/media-policy";
import { MEDIA_UPLOAD_TYPES, type MediaPort } from "@scaffold/core/ports";

import { moodleCall } from "./api";
import { isRecord } from "./bridge/protocol";

export function createMoodleMediaPort(cmid: number): MediaPort {
  return {
    resolve: async (mediaId) => {
      const response = await moodleCall("mod_scaffold_resolve_media", {
        cmid,
        mediaid: mediaId,
      });

      if (typeof response.url !== "string") {
        throw new Error("Moodle media resolver did not return a URL");
      }

      return response.url;
    },
    list: async (filter) => {
      const response = await moodleCall("mod_scaffold_list_media", {
        cmid,
        kind: filter?.kind ?? "",
        mediatype: filter?.mediaType ?? "",
      });

      if (!Array.isArray(response.items)) return [];
      const items: unknown[] = response.items;
      return items.flatMap((raw) => {
        if (!isRecord(raw) || typeof raw.id !== "string" || typeof raw.url !== "string") return [];
        const mediaType = MEDIA_UPLOAD_TYPES.find((type) => type === raw.mediaType);
        if (!mediaType) return [];
        return [
          {
            id: raw.id,
            url: raw.url,
            mediaType,
            fileName: typeof raw.fileName === "string" ? raw.fileName : "",
            mimeType: typeof raw.mimeType === "string" ? raw.mimeType : "",
            size: typeof raw.size === "number" ? raw.size : 0,
            ...(typeof raw.createdAt === "string" ? { createdAt: raw.createdAt } : {}),
          },
        ];
      });
    },
    upload: async (file, meta, onProgress) => {
      const mediaType = validateMediaUploadFile(file, meta.mediaType);
      onProgress?.(0);
      const dataUrl = await readFileAsDataUrl(file);
      onProgress?.(60);

      const response = await moodleCall("mod_scaffold_upload_media", {
        cmid,
        mediatype: mediaType,
        filename: file.name,
        contenttype: file.type,
        dataurl: dataUrl,
      });

      if (typeof response.mediaId !== "string" || typeof response.url !== "string") {
        throw new Error("Moodle media upload did not return a media id and URL");
      }

      onProgress?.(100);
      return {
        id: response.mediaId,
        url: response.url,
        mediaType,
        fileName: file.name,
        mimeType: file.type,
        size: file.size,
      };
    },
  };
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
        return;
      }
      reject(new Error("could not read media file"));
    });
    reader.addEventListener("error", () => {
      reject(reader.error ?? new Error("could not read media file"));
    });
    reader.readAsDataURL(file);
  });
}
