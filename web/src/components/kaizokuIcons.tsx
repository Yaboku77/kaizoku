import React from 'react';
import { kaizokuPath, kaizokuViewBox } from '../../../src/components/kaizokuMark';

export function GuestIcon({ className }: { className: string }) {
  return (
    <svg aria-hidden="true" className={className} viewBox={kaizokuViewBox} fill="currentColor">
      <path fillRule="evenodd" d={kaizokuPath} />
    </svg>
  );
}

interface IconProps extends React.SVGProps<SVGSVGElement> {
  size?: number;
}

/** Kaizoku emblem SVG sourced from kaizoku.svg / kaizokuMark */
export function KaizokuCatIcon({
  className = '',
  pulse = false,
  ...props
}: IconProps & { pulse?: boolean }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={kaizokuViewBox}
      width="1em"
      height="1em"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      data-kaizoku-sync=""
      className={`${pulse ? 'kaizoku-pulse' : ''} ${className}`}
      {...props}
    >
      <path fillRule="evenodd" d={kaizokuPath} />
    </svg>
  );
}

export function KaizokuWordmark({ showTv = true }: { showTv?: boolean }) {
  return (
    <span className="inline-flex items-baseline gap-0.5 select-none h-7 leading-none">
      <span
        className="font-black tracking-[-0.06em] text-[1.125rem] leading-[28px] text-foreground"
        style={{ fontFamily: 'var(--font-sans)' }}
      >
        KAIZOKU
      </span>
      {showTv && (
        <span className="text-[0.52rem] font-extrabold tracking-[0.04em] text-foreground/85 leading-none translate-y-[-1px]">
          TV
        </span>
      )}
    </span>
  );
}

export const kaizokuCatIcon = KaizokuCatIcon;
export const kaizokuWordmark = KaizokuWordmark;

function MediaSvg({
  name,
  path,
  size = 24,
  className = '',
  ...props
}: IconProps & { name: string; path: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      data-media-icon={name}
      fill="currentColor"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <path fillRule="evenodd" d={path} />
    </svg>
  );
}

export function HomeIcon(props: IconProps) {
  return (
    <MediaSvg
      name="home"
      path="M10.72 2.54a2 2 0 0 1 2.56 0l8.09 6.74a1.25 1.25 0 0 1-.8 2.21H20V19a2 2 0 0 1-2 2h-3.5v-5.5a1.5 1.5 0 0 0-1.5-1.5h-2a1.5 1.5 0 0 0-1.5 1.5V21H6a2 2 0 0 1-2-2v-7.51h-.57a1.25 1.25 0 0 1-.8-2.21l8.09-6.74Z"
      {...props}
    />
  );
}

export function DiscoverIcon(props: IconProps) {
  return (
    <MediaSvg
      name="discover"
      path="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm5.05 4.95-2.6 7.5-7.5 2.6 2.6-7.5 7.5-2.6ZM12 10.9a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 0 0 0-2.2Z"
      {...props}
    />
  );
}

export function CommunityIcon(props: IconProps) {
  return (
    <MediaSvg
      name="community"
      path="M5 3a3 3 0 0 0-3 3v5.5a3 3 0 0 0 3 3h.5v2.86l4.2-2.86H14a3 3 0 0 0 3-3V6a3 3 0 0 0-3-3H5Zm.5 4.1h8v1.6h-8V7.1Zm0 3h5.5v1.6H5.5v-1.6ZM19 8a3 3 0 0 1 3 3v5.5a3 3 0 0 1-3 3h-.5v2.86l-4.2-2.86H11a3 3 0 0 1-2.69-1.69L10.4 16.4H14a5 5 0 0 0 5-5V8Z"
      {...props}
    />
  );
}

export function HistoryIcon(props: IconProps) {
  return (
    <MediaSvg
      name="history"
      path="M12.6 2.5A9.5 9.5 0 1 1 3.42 14h2.45a7.1 7.1 0 1 0 .82-6H9v2.4H2.5V3.9h2.4v2.46a9.48 9.48 0 0 1 7.7-3.86Zm0 4a5.5 5.5 0 1 0 0 11 5.5 5.5 0 1 0 0-11Zm.75 1.7h-1.5v4.19l2.77 1.6.75-1.3-2.02-1.17V8.2Z"
      {...props}
    />
  );
}

export function ProfileIcon(props: IconProps) {
  return (
    <MediaSvg
      name="profile"
      path="M12 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9Zm0 10.8c-4.61 0-8.3 2.64-8.3 5.9v1.4h16.6v-1.4c0-3.26-3.69-5.9-8.3-5.9Z"
      {...props}
    />
  );
}

export function SubIcon(props: IconProps) {
  return (
    <MediaSvg
      name="sub"
      path="M5 4h14a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3Zm3.5 4.5a3.5 3.5 0 1 0 0 7h2v-1.6h-2a1.9 1.9 0 1 1 0-3.8h2V8.5h-2Zm8 0a3.5 3.5 0 1 0 0 7h2v-1.6h-2a1.9 1.9 0 1 1 0-3.8h2V8.5h-2Z"
      {...props}
    />
  );
}

export function DubIcon(props: IconProps) {
  return (
    <MediaSvg
      name="dub"
      path="M12 2a3.75 3.75 0 0 1 3.75 3.75v5.5a3.75 3.75 0 1 1-7.5 0v-5.5A3.75 3.75 0 0 1 12 2ZM5 10.5h2v1a5 5 0 0 0 10 0v-1h2v1a7 7 0 0 1-6 6.93V20h3v2H8v-2h3v-1.57a7 7 0 0 1-6-6.93v-1Z"
      {...props}
    />
  );
}

export function CalendarMediaIcon(props: IconProps) {
  return (
    <MediaSvg
      name="calendar"
      path="M7 2a1 1 0 0 1 1 1v2h8V3a1 1 0 1 1 2 0v2h1a3 3 0 0 1 3 3v11a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3h1V3a1 1 0 0 1 1-1ZM4 10h16v1.5H4V10Zm2 4h2.5v2.5H6V14Zm4.75 0h2.5v2.5h-2.5V14Zm4.75 0H18v2.5h-2.5V14Z"
      {...props}
    />
  );
}

export function EpisodeIcon(props: IconProps) {
  return (
    <MediaSvg
      name="episode"
      path="M4.6 5.7l13-3.5a2.5 2.5 0 0 1 3.06 1.77L21.7 8 3 13 2 9a2.5 2.5 0 0 1 2.6-3.3ZM7.25 5l3.7 3.7 1.75-.47-3.7-3.7-1.75.47Zm6.65-1.79 3.7 3.7 1.75-.47-3.7-3.7-1.75.47ZM3 13.75h19v5.5A2.75 2.75 0 0 1 19.25 22H5.75A2.75 2.75 0 0 1 3 19.25v-5.5Zm8 1.3v5.65l4.6-2.83L11 15.05Z"
      {...props}
    />
  );
}
