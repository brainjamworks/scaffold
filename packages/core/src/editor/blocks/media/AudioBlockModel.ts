import { AudioBlockAttrsSchema, type AudioBlockAttrs } from "@scaffold/contracts";

import { useResolvedMediaBlockSource } from "@/editor/media/presentation/use-resolved-media-block-source";

export interface AudioMediaPort {
  resolve: (mediaId: string) => Promise<string>;
}

export function parseAudioBlockData(raw: unknown): AudioBlockAttrs | null {
  const parsed = AudioBlockAttrsSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function useResolvedAudioBlockSource(
  data: AudioBlockAttrs | null,
  mediaPort: AudioMediaPort | null,
) {
  return useResolvedMediaBlockSource(data, mediaPort);
}
