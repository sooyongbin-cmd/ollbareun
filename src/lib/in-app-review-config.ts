// Shared label for the existing system_configs row and its settings-detail form.
export const inAppReviewConfigDescription = "인앱리뷰팝업";

export function isInAppReviewConfigDescription(description: string | null | undefined): boolean {
  return description === inAppReviewConfigDescription;
}
