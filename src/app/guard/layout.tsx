import {
  defaultKakaoOpenGraphMetadata,
  getKakaoOpenGraphMetadata,
} from "@/lib/system-configs";
import type { Metadata, ResolvingMetadata, Viewport } from "next";
import GuardBrowserInfo from "./guard-browser-info";
import GuardInstallPrompt from "./guard-install-prompt";
import GuardZoomScope from "./guard-zoom-scope";
import GuardNativeReviewContext from "./guard-native-review-context";

export const dynamic = "force-dynamic";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  colorScheme: "only light",
};

export async function generateMetadata(
  _: object,
  parent: ResolvingMetadata,
): Promise<Metadata> {
  let kakaoMetadata = defaultKakaoOpenGraphMetadata;

  try {
    kakaoMetadata = await getKakaoOpenGraphMetadata();
  } catch {
    // Keep the public guard page available when the settings store is unavailable.
  }

  const parentMetadata = await parent;

  return {
    title: "주식회사 올바름",
    manifest: "/guard/manifest.webmanifest",
    icons: { icon: "/icons/logo_only_color.svg", apple: "/icons/logo_only_color-180.png" },
    openGraph: {
      ...parentMetadata.openGraph,
      url: "/guard",
      title: kakaoMetadata.title,
      description: kakaoMetadata.description,
    },
    twitter: {
      ...parentMetadata.twitter,
      title: kakaoMetadata.title,
      description: kakaoMetadata.description,
    },
  };
}

export default async function GuardLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <GuardZoomScope>
      <GuardNativeReviewContext />
      {children}
      <GuardBrowserInfo />
      <GuardInstallPrompt />
    </GuardZoomScope>
  );
}
