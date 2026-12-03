import { useMemo } from "react";
import { encode } from "uqr";

/** A QR code as SVG, made in the browser. Dark on white in every theme: that is what cameras read. */
export function QrCode({ value, label, size = 220 }: { value: string; label: string; size?: number }) {
  const { modules, path } = useMemo(() => {
    const code = encode(value, { ecc: "M", border: 2 });
    const squares = code.data.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : "")));
    return { modules: code.size, path: squares.join("") };
  }, [value]);

  return (
    <svg
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox={`0 0 ${modules} ${modules}`}
      shapeRendering="crispEdges"
      className="block h-auto max-w-full"
    >
      <rect width={modules} height={modules} fill="#ffffff" />
      <path d={path} fill="#17211c" />
    </svg>
  );
}
