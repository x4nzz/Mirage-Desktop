import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function base({ size = 18, ...rest }: IconProps): SVGProps<SVGSVGElement> {
  return {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.9,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
    ...rest,
  };
}

export function IconPlay(props: IconProps): JSX.Element {
  return (
    <svg {...base(props)} fill="currentColor" stroke="none">
      <path d="M8 5.2c0-.9 1-1.4 1.7-.9l9 6.8c.6.5.6 1.3 0 1.8l-9 6.8c-.7.5-1.7 0-1.7-.9V5.2Z" />
    </svg>
  );
}

export function IconPause(props: IconProps): JSX.Element {
  return (
    <svg {...base(props)} fill="currentColor" stroke="none">
      <rect x="7" y="4.5" width="3.6" height="15" rx="1.3" />
      <rect x="13.4" y="4.5" width="3.6" height="15" rx="1.3" />
    </svg>
  );
}

export function IconNext(props: IconProps): JSX.Element {
  return (
    <svg {...base(props)} fill="currentColor" stroke="none">
      <path d="M6 6.1c0-.8.9-1.3 1.5-.8l8 5.9c.6.4.6 1.2 0 1.6l-8 5.9c-.6.5-1.5 0-1.5-.8V6.1Z" />
      <rect x="16.6" y="5" width="2.6" height="14" rx="1.3" />
    </svg>
  );
}

export function IconPrev(props: IconProps): JSX.Element {
  return (
    <svg {...base(props)} fill="currentColor" stroke="none">
      <path d="M18 6.1c0-.8-.9-1.3-1.5-.8l-8 5.9c-.6.4-.6 1.2 0 1.6l8 5.9c.6.5 1.5 0 1.5-.8V6.1Z" />
      <rect x="4.8" y="5" width="2.6" height="14" rx="1.3" />
    </svg>
  );
}

export function IconShuffle(props: IconProps): JSX.Element {
  return (
    <svg {...base(props)}>
      <path d="M17 4.5 20.5 8 17 11.5" />
      <path d="M17 12.5 20.5 16 17 19.5" />
      <path d="M3.5 8h3.2c1.3 0 2.5.6 3.3 1.7l4.3 5.6c.8 1 2 1.7 3.2 1.7h3" />
      <path d="M3.5 16h3.2c1.3 0 2.5-.6 3.3-1.7l1-1.3" />
      <path d="m14.4 8.9 1-1.2c.7-1 1.9-1.7 3.1-1.7h2" />
    </svg>
  );
}

export function IconRepeat(props: IconProps): JSX.Element {
  return (
    <svg {...base(props)}>
      <path d="M6.5 6.5h11a3 3 0 0 1 3 3v2" />
      <path d="m9.5 3.5-3 3 3 3" />
      <path d="M17.5 17.5h-11a3 3 0 0 1-3-3v-2" />
      <path d="m14.5 20.5 3-3-3-3" />
    </svg>
  );
}

export function IconRepeatOne(props: IconProps): JSX.Element {
  return (
    <svg {...base(props)}>
      <path d="M6.5 6.5h11a3 3 0 0 1 3 3v2" />
      <path d="m9.5 3.5-3 3 3 3" />
      <path d="M17.5 17.5h-11a3 3 0 0 1-3-3v-2" />
      <path d="m14.5 20.5 3-3-3-3" />
      <path d="M12 10.6v3.2" strokeWidth={1.7} />
      <path d="M11 11.4 12 10.6" strokeWidth={1.7} />
    </svg>
  );
}

export function IconVolume(props: IconProps): JSX.Element {
  return (
    <svg {...base(props)}>
      <path d="M4 9.5h2.8L11 6.2v11.6L6.8 14.5H4z" />
      <path d="M14.8 9a4 4 0 0 1 0 6" />
      <path d="M17.6 6.6a7.5 7.5 0 0 1 0 10.8" />
    </svg>
  );
}

export function IconMute(props: IconProps): JSX.Element {
  return (
    <svg {...base(props)}>
      <path d="M4 9.5h2.8L11 6.2v11.6L6.8 14.5H4z" />
      <path d="m15 9.5 5 5" />
      <path d="m20 9.5-5 5" />
    </svg>
  );
}

export function IconHeart(props: IconProps & { filled?: boolean }): JSX.Element {
  const { filled, ...rest } = props;
  return (
    <svg {...base(rest)} fill={filled ? "currentColor" : "none"}>
      <path d="M12 19.2s-7.4-4.4-7.4-9.1a4 4 0 0 1 7.4-2.3 4 4 0 0 1 7.4 2.3c0 4.7-7.4 9.1-7.4 9.1Z" />
    </svg>
  );
}

export function IconHome(props: IconProps): JSX.Element {
  return (
    <svg {...base(props)}>
      <path d="M4 10.4 12 4l8 6.4V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19v-8.6Z" />
      <path d="M9.5 20.5v-6h5v6" />
    </svg>
  );
}

export function IconSearch(props: IconProps): JSX.Element {
  return (
    <svg {...base(props)}>
      <circle cx="11" cy="11" r="6.4" />
      <path d="m16 16 4 4" />
    </svg>
  );
}

export function IconLibrary(props: IconProps): JSX.Element {
  return (
    <svg {...base(props)}>
      <path d="M5 4.5v15" />
      <path d="M9.5 4.5v15" />
      <path d="M14 5.2l4.4 13.4" />
    </svg>
  );
}

export function IconSettings(props: IconProps): JSX.Element {
  return (
    <svg {...base(props)}>
      <circle cx="12" cy="12" r="3.1" />
      <path d="M12 3.4v2M12 18.6v2M4.9 7.8l1.7 1M17.4 15.2l1.7 1M4.9 16.2l1.7-1M17.4 8.8l1.7-1" />
    </svg>
  );
}

export function IconQueue(props: IconProps): JSX.Element {
  return (
    <svg {...base(props)}>
      <path d="M4 6.5h11" />
      <path d="M4 12h11" />
      <path d="M4 17.5h7" />
      <path d="M18.5 10.5v7.2" />
      <circle cx="17" cy="18.4" r="1.7" />
    </svg>
  );
}

export function IconExpand(props: IconProps): JSX.Element {
  return (
    <svg {...base(props)}>
      <path d="M9 4.5H4.5V9" />
      <path d="M15 4.5h4.5V9" />
      <path d="M9 19.5H4.5V15" />
      <path d="M15 19.5h4.5V15" />
    </svg>
  );
}

export function IconLyrics(props: IconProps): JSX.Element {
  return (
    <svg {...base(props)}>
      <path d="M4.5 7h11" />
      <path d="M4.5 12h15" />
      <path d="M4.5 17h8" />
    </svg>
  );
}

export function IconClose(props: IconProps): JSX.Element {
  return (
    <svg {...base(props)}>
      <path d="m6 6 12 12" />
      <path d="m18 6-12 12" />
    </svg>
  );
}

export function IconChevronDown(props: IconProps): JSX.Element {
  return (
    <svg {...base(props)}>
      <path d="m6 9.5 6 6 6-6" />
    </svg>
  );
}

export function IconMinimize(props: IconProps): JSX.Element {
  return (
    <svg {...base(props)} strokeWidth={1.6}>
      <path d="M5 12h14" />
    </svg>
  );
}

export function IconMaximize(props: IconProps): JSX.Element {
  return (
    <svg {...base(props)} strokeWidth={1.6}>
      <rect x="5.5" y="5.5" width="13" height="13" rx="2" />
    </svg>
  );
}

export function IconRestore(props: IconProps): JSX.Element {
  return (
    <svg {...base(props)} strokeWidth={1.6}>
      <rect x="4.5" y="8.5" width="11" height="11" rx="2" />
      <path d="M8.5 8.5v-2a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-2" />
    </svg>
  );
}

export function IconSpark(props: IconProps): JSX.Element {
  return (
    <svg {...base(props)} fill="currentColor" stroke="none">
      <path d="M12 3.5l1.7 4.6 4.8 1.7-4.8 1.7L12 16.1l-1.7-4.6L5.5 9.8l4.8-1.7L12 3.5Z" />
      <path d="M18.2 15.2l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z" opacity={0.72} />
    </svg>
  );
}

export function IconRefresh(props: IconProps): JSX.Element {
  return (
    <svg {...base(props)} fill="none">
      <path d="M20 12a8 8 0 1 1-2.6-5.9" strokeLinecap="round" />
      <path d="M20 4.2V9h-4.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
