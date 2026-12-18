import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export async function readFileBytes(file: File): Promise<number[]> {
  if (typeof (file as any).bytes !== "undefined" && Array.isArray((file as any).bytes)) {
    return (file as any).bytes;
  }
  if (typeof file.arrayBuffer === "function") {
    try {
      const buffer = await file.arrayBuffer();
      return Array.from(new Uint8Array(buffer));
    } catch {
      // Fall through to FileReader
    }
  }
  if (typeof FileReader !== "undefined") {
    return new Promise<number[]>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) {
          resolve(Array.from(new Uint8Array(reader.result)));
        } else {
          resolve([]);
        }
      };
      reader.onerror = () => reject(reader.error || new Error("Failed to read file"));
      reader.readAsArrayBuffer(file);
    });
  }
  return [];
}
