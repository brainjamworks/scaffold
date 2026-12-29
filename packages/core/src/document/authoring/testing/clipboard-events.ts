export function createClipboardEvent(
  type: "copy" | "paste",
  clipboardData: DataTransfer,
): ClipboardEvent {
  return new ClipboardEvent(type, { bubbles: true, cancelable: true, clipboardData });
}
