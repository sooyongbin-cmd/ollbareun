type WorkerIOSPlugin = {
  scanTag(): Promise<{ records: string[]; cancelled?: boolean }>;
  notificationPermission(): Promise<{ status: "granted" | "prompt" | "denied" }>;
  registerNotifications(): Promise<{ token: string; environment: "development" | "production" }>;
  consumeEducationTap(): Promise<{ opened: boolean }>;
  addListener(event: "educationTap", handler: () => void): Promise<{ remove(): Promise<void> }>;
};

export function getWorkerIOSPlugin() {
  if (typeof window === "undefined") return undefined;
  const capacitor = (window as Window & {
    Capacitor?: { getPlatform?: () => string; Plugins?: { OlbareumWorker?: WorkerIOSPlugin } };
  }).Capacitor;
  return capacitor?.getPlatform?.() === "ios" ? capacitor.Plugins?.OlbareumWorker : undefined;
}
