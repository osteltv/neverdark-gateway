import type { ReactNode, SVGProps } from 'react';

const S = ({ children, size = 15, ...rest }: SVGProps<SVGSVGElement> & { size?: number; children: ReactNode }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.6"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
    {children}
  </svg>
);

export const IconControl = (p: { size?: number }) => <S {...p}><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></S>;
export const IconTopology = (p: { size?: number }) => <S {...p}><circle cx="5" cy="6" r="2.2" /><circle cx="5" cy="18" r="2.2" /><circle cx="19" cy="12" r="2.4" /><path d="M7.2 6.6 16.8 11M7.2 17.4 16.8 13" /></S>;
export const IconTraffic = (p: { size?: number }) => <S {...p}><path d="M2 13h4l2.5-6 3 12 3-9 2 3H22" /></S>;
export const IconRoutes = (p: { size?: number }) => <S {...p}><circle cx="6" cy="18" r="2.4" /><circle cx="18" cy="6" r="2.4" /><path d="M8.4 18H14a3.6 3.6 0 0 0 0-7.2H9.6A3.6 3.6 0 0 1 9.6 3.6H15" /></S>;
export const IconFleet = (p: { size?: number }) => <S {...p}><rect x="3" y="4" width="18" height="6" rx="1.6" /><rect x="3" y="14" width="18" height="6" rx="1.6" /><path d="M7 7h.01M7 17h.01" /></S>;
export const IconAgents = (p: { size?: number }) => <S {...p}><rect x="3" y="4" width="18" height="16" rx="2.4" /><path d="m7 9 2.4 2.2L7 13.4M12 14h5" /></S>;
export const IconTools = (p: { size?: number }) => <S {...p}><path d="M14.5 6.5a3.6 3.6 0 0 0 4.9 4.4l-8.8 8.8a2.4 2.4 0 0 1-3.4-3.4l8.8-8.8a3.6 3.6 0 0 0-1.5-1Z" /><path d="m4 4 4.5 4.5" /></S>;
export const IconPolicy = (p: { size?: number }) => <S {...p}><path d="M12 3 5 6v6c0 4.2 2.9 7.7 7 9 4.1-1.3 7-4.8 7-9V6l-7-3Z" /><path d="m9.2 12 2 2 3.6-3.8" /></S>;
export const IconSystem = (p: { size?: number }) => <S {...p}><circle cx="12" cy="12" r="3.2" /><path d="M12 2.8v2.4M12 18.8v2.4M4.6 4.6l1.7 1.7M17.7 17.7l1.7 1.7M2.8 12h2.4M18.8 12h2.4M4.6 19.4l1.7-1.7M17.7 6.3l1.7-1.7" /></S>;
export const IconSearch = (p: { size?: number }) => <S {...p}><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></S>;
export const IconCopy = (p: { size?: number }) => <S {...p}><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M15 5.5A2.5 2.5 0 0 0 12.5 3H6a2 2 0 0 0-2 2v6.5A2.5 2.5 0 0 0 6.5 14" /></S>;
export const IconCheck = (p: { size?: number }) => <S {...p}><path d="m4.5 12.5 5 5L20 6.5" /></S>;
export const IconPlus = (p: { size?: number }) => <S {...p}><path d="M12 5v14M5 12h14" /></S>;
export const IconClose = (p: { size?: number }) => <S {...p}><path d="m6 6 12 12M18 6 6 18" /></S>;
export const IconRefresh = (p: { size?: number }) => <S {...p}><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 5v6h-6" /></S>;
export const IconChevron = (p: { size?: number }) => <S {...p}><path d="m9 6 6 6-6 6" /></S>;
export const IconAlert = (p: { size?: number }) => <S {...p}><path d="M12 4.5 2.8 20h18.4L12 4.5Z" /><path d="M12 10v4.5M12 17.4h.01" /></S>;
export const IconBolt = (p: { size?: number }) => <S {...p}><path d="M13.5 2.5 5 13.5h5.5L10 21.5 19 10h-5.5l0-7.5Z" /></S>;
export const IconClock = (p: { size?: number }) => <S {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></S>;
export const IconTrash = (p: { size?: number }) => <S {...p}><path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l.8 12.5h9.4L17.5 7" /></S>;
export const IconKey = (p: { size?: number }) => <S {...p}><circle cx="8" cy="16" r="3.6" /><path d="m10.6 13.4 8.9-8.9M16.5 7.5 19 10M14 10l2 2" /></S>;
export const IconLock = (p: { size?: number }) => <S {...p}><rect x="4.5" y="10" width="15" height="10.5" rx="2.2" /><path d="M8 10V7.5a4 4 0 0 1 8 0V10" /></S>;
export const IconArrowUpRight = (p: { size?: number }) => <S {...p}><path d="M7 17 17 7M8.5 7H17v8.5" /></S>;
export const IconDownload = (p: { size?: number }) => <S {...p}><path d="M12 3.5v11M7.5 10.5 12 15l4.5-4.5M4 19.5h16" /></S>;
export const IconPlay = (p: { size?: number }) => <S {...p}><path d="M7.5 4.8 19 12 7.5 19.2V4.8Z" /></S>;
export const IconPulse = (p: { size?: number }) => <S {...p}><circle cx="12" cy="12" r="2.4" /><circle cx="12" cy="12" r="6.4" opacity=".45" /><circle cx="12" cy="12" r="10" opacity=".18" /></S>;

/** The product mark: a lit aperture inside the dark. Monochrome, no imitation branding. */
export const Mark = ({ size = 22 }: { size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" fill="none">
    <rect x="1.2" y="1.2" width="21.6" height="21.6" rx="6" stroke="currentColor" strokeOpacity=".28" strokeWidth="1.2" />
    <path d="M8 16.5V7.5l8 9V7.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="18.6" cy="5.4" r="1.5" fill="var(--ember)" />
  </svg>
);
