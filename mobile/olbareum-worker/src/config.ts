import appJson from '../app.json';

/** 앱을 열었을 때 처음 띄우는 근무자 웹 화면. */
export const START_URL = 'https://www.olbareum.com/guard';

/** 앱 안의 웹뷰에서 열어도 되는 호스트. 그 밖의 주소는 Safari로 넘긴다. */
const ALLOWED_HOSTS = new Set(['www.olbareum.com', 'olbareum.com']);

/** NFC 스티커 주소처럼 밖에서 들어온 링크를 앱이 받아도 되는 경로. */
const APP_PATH_PREFIX = '/guard';

/** 웹에서 이 앱을 구분할 수 있도록 User-Agent에 붙이는 이름. */
export const USER_AGENT_TOKEN = 'OlbareumWorkeriOS';

/** 브랜드 색. 웹 매니페스트의 theme_color와 같다. */
export const BRAND_COLOR = '#0066CC';

export const APP_VERSION: string = appJson.expo.version;

/**
 * https 주소에서 호스트와 경로만 뽑는다.
 * React Native의 URL 구현은 환경에 따라 일부 속성이 빠져 있어 직접 나눈다.
 */
function parseHttps(url: string): { host: string; path: string } | null {
  const match = /^https:\/\/([^/?#:@]+)(?::\d+)?([^?#]*)/i.exec(url.trim());
  if (!match) {
    return null;
  }
  return { host: match[1].toLowerCase(), path: match[2] || '/' };
}

export function isAllowedHost(url: string): boolean {
  const parsed = parseHttps(url);
  return parsed !== null && ALLOWED_HOSTS.has(parsed.host);
}

/** 유니버설 링크로 들어온 주소가 근무자 화면 주소인지 확인한다. */
export function isAppUrl(url: string): boolean {
  const parsed = parseHttps(url);
  if (parsed === null || !ALLOWED_HOSTS.has(parsed.host)) {
    return false;
  }
  return parsed.path === APP_PATH_PREFIX || parsed.path.startsWith(`${APP_PATH_PREFIX}/`);
}
