import NotificationReadMarker from "@/app/manager/(protected)/notification-read-marker";
import DetailForm from "./detail-form";

type PageProps = { params: Promise<{ id: string }> };

export default function DetailPage({ params }: PageProps) {
  return <><NotificationReadMarker /><DetailForm params={params} /></>;
}
