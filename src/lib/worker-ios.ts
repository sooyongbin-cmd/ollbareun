type WorkerIOSSpeechResult = { sessionId: string; transcript: string };

type WorkerIOSPlugin = {
  scanTag(): Promise<{ records: string[]; cancelled?: boolean }>;
  notificationPermission(): Promise<{ status: "granted" | "prompt" | "denied" }>;
  registerNotifications(): Promise<{ token: string; environment: "development" | "production" }>;
  consumeEducationTap(): Promise<{ opened: boolean }>;
  startSpeechRecognition?(options: { sessionId: string }): Promise<{ transcript: string }>;
  stopSpeechRecognition?(options: { sessionId: string }): Promise<void>;
  addListener(event: "educationTap", handler: () => void): Promise<{ remove(): Promise<void> }>;
  addListener(event: "speechResult", handler: (result: WorkerIOSSpeechResult) => void): Promise<{ remove(): Promise<void> }>;
};

export function getWorkerIOSPlugin() {
  if (typeof window === "undefined") return undefined;
  const capacitor = (window as Window & {
    Capacitor?: { getPlatform?: () => string; Plugins?: { OlbareumWorker?: WorkerIOSPlugin } };
  }).Capacitor;
  return capacitor?.getPlatform?.() === "ios" ? capacitor.Plugins?.OlbareumWorker : undefined;
}
