export type TimelinePresentation = "vertical" | "carousel";

export function scrollTimelineEventIntoView(
  track: HTMLElement,
  timelineEvent: HTMLElement,
  presentation: TimelinePresentation,
  behavior: ScrollBehavior,
) {
  const trackRect = track.getBoundingClientRect();
  const eventRect = timelineEvent.getBoundingClientRect();
  if (presentation === "vertical") {
    const centeredTop =
      track.scrollTop + eventRect.top - trackRect.top - (track.clientHeight - eventRect.height) / 2;
    track.scrollTo({ top: centeredTop, behavior });
    return;
  }
  const centeredLeft =
    track.scrollLeft + eventRect.left - trackRect.left - (track.clientWidth - eventRect.width) / 2;
  track.scrollTo({ left: centeredLeft, behavior });
}
