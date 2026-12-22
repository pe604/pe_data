import {
  Banknote,
  Building2,
  CarFront,
  Cpu,
  Eye,
  Factory,
  FileText,
  Flag,
  Globe,
  GraduationCap,
  Handshake,
  HeartPulse,
  History,
  Landmark,
  Microchip,
  Shapes,
  Shield,
  ShoppingBag,
  Smartphone,
  Sprout,
  TrendingUp,
  TriangleAlert,
  Truck,
  Zap,
  type LucideIcon,
} from "lucide-react";

// The letter's icons (SPEC §15.16.3, C1), by Lucide name. Only these are bundled; an unknown name draws "shapes".
export const LETTER_ICONS: Record<string, LucideIcon> = {
  "shopping-bag": ShoppingBag,
  smartphone: Smartphone,
  landmark: Landmark,
  cpu: Cpu,
  "heart-pulse": HeartPulse,
  factory: Factory,
  zap: Zap,
  shield: Shield,
  "car-front": CarFront,
  microchip: Microchip,
  truck: Truck,
  sprout: Sprout,
  "graduation-cap": GraduationCap,
  "building-2": Building2,
  shapes: Shapes,
  handshake: Handshake,
  banknote: Banknote,
  "file-text": FileText,
  history: History,
  globe: Globe,
  eye: Eye,
  "triangle-alert": TriangleAlert,
  flag: Flag,
  "trending-up": TrendingUp,
};

/** A Lucide icon by name, never smaller than 14px. */
export function Icon({ name, size = 16 }: { name: string; size?: number }) {
  const I = LETTER_ICONS[name] ?? Shapes;
  return <I size={Math.max(14, size)} strokeWidth={2} aria-hidden focusable={false} className="lv-ic" />;
}
