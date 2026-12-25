import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

/** icon.svg for iPhone home screens, without the rounded corners: iOS cuts its own. */
export default function AppleIcon() {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "#0f151e",
      }}
    >
      <svg width="148" height="148" viewBox="0 0 32 32">
        <circle cx="13" cy="13" r="8" fill="#ff8a2a" />
        <circle cx="13" cy="13" r="4.6" fill="none" stroke="#0f151e" strokeWidth="1.6" />
        <circle cx="19.5" cy="19.5" r="8" fill="none" stroke="#e8edf3" strokeWidth="2" />
        <path
          d="M19.5 9v3.4M19.5 26.6V30M9 19.5h3.4M26.6 19.5H30"
          stroke="#e8edf3"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
    </div>,
    size,
  );
}
