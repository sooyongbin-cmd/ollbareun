// Description of the existing settings row, confirmed from the administrator's screen.
export const inAppReviewConfigDescription = "[시스템] 인앱리뷰팝업 Y/N";
export const inAppReviewConfigSearchPattern = "%인앱리뷰팝업%";

export function isInAppReviewConfigDescription(description: string | null | undefined): boolean {
  return typeof description === "string"
    && description.trim().replace(/\s+/g, " ") === inAppReviewConfigDescription;
}
