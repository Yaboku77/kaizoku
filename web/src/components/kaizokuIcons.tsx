import React from 'react';

interface IconProps extends React.SVGProps<SVGSVGElement> {
  size?: number;
}

/** Exact kaizoku Cat Silhouette SVG extracted from kaizoku.cx (kaizokuSyncIcon) */
export function KaizokuCatIcon({
  className = '',
  pulse = false,
  ...props
}: IconProps & { pulse?: boolean }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="73.8592 127.964 206.375 198.0548"
      width="1em"
      height="1em"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      data-kaizoku-sync=""
      className={`${pulse ? 'kaizoku-pulse' : ''} ${className}`}
      {...props}
    >
      <path d="m 247.27543,314.70152 c -6.10955,-6.70519 -16.14364,-12.9409 -13.93299,-23.42798 2.12389,-20.22967 4.00106,-40.51893 3.43613,-60.89302 0.32828,-23.84505 -0.7151,-47.80644 -4.67234,-71.32308 -21.29031,23.99166 -31.12328,55.278 -42.21767,84.73199 -3.89541,12.27935 -21.71766,7.83903 -21.86694,-4.43985 -6.30241,-22.41752 -15.57712,-44.12149 -29.46365,-62.93722 -3.96932,-3.43831 -12.49125,-22.4167 -14.54817,-9.93684 -7.96323,36.33701 -8.31833,73.85796 -6.24645,110.84721 2.19408,10.98054 -3.58307,20.65309 -14.39585,23.75435 -7.691633,1.63664 -18.686185,16.40367 -24.689738,6.4484 -5.549778,-6.39186 -6.386914,-14.77824 3.524397,-16.80023 3.650034,-4.06414 14.883155,-3.99688 13.428515,-10.68708 -0.363081,-6.16925 -0.502499,-12.34844 -0.722494,-18.52376 -6.011978,0.12421 -20.194572,9.14755 -21.048961,0.29803 4.558972,-3.34862 14.481259,-4.72681 17.663382,-6.27314 -5.30158,-0.36703 -12.065997,2.00733 -16.203654,-1.67557 2.654494,-5.22286 11.415092,-2.80527 16.759698,-3.75272 5.21548,0.98551 2.118507,-6.2941 3.203468,-9.41871 1.362186,-31.92446 2.830394,-64.401 12.138507,-95.17623 1.6606,-12.81687 17.56784,-17.5421 25.47531,-6.99678 20.47568,20.4649 38.19519,44.34874 47.58582,71.98892 4.61856,-4.03449 7.71667,-17.72071 12.32719,-24.95391 9.91397,-19.20957 21.02511,-38.64633 37.33735,-53.16525 7.54853,-8.78842 20.64347,-3.59999 20.62749,7.78422 8.57544,35.65229 6.90072,72.55248 7.54692,108.94394 6.47271,0.53048 13.50356,-0.74591 19.53337,1.55892 -0.40011,6.92584 -15.88203,1.54318 -17.9692,4.29818 5.80571,3.1568 22.13502,1.93763 20.18934,10.35691 -7.79577,3.09455 -24.35445,-11.17611 -22.65057,3.17853 1.34495,11.08 -7.66567,25.29061 3.96573,32.80224 7.93679,6.06024 16.23111,15.77249 3.76586,22.34018 -6.35101,7.76687 -12.98193,-5.80286 -17.8798,-8.95065 z m -36.07374,-34.0964 c -9.58671,-2.83824 -11.53728,-17.20921 -2.66126,-22.20068 9.07411,-6.48726 22.3771,4.08888 18.20146,14.33921 -1.92914,6.54286 -9.18288,9.79938 -15.5402,7.86147 z m -75.26977,-2.55526 c -11.469,-1.7362 -13.22099,-19.59021 -2.32646,-23.45757 10.02949,-4.7738 21.46818,7.15397 15.81668,16.84718 -2.45128,4.77109 -8.13415,7.97894 -13.49022,6.61039 z" />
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
