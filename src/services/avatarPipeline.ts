import type { Member, TopGanttProject } from "../engine/types.ts";

export const AVATAR_SIZE_PX = 128;
export const LOGO_MAX_WIDTH_PX = 256;
export const LOGO_MAX_HEIGHT_PX = 128;

const SAFE_DATA_IMAGE_RE = /^data:image\/(webp|png|jpeg);base64,[A-Za-z0-9+/=]+$/i;
const SUPPORTED_IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|svg|avif|bmp)$/i;

export interface ImageFileEntry {
  name: string;
  file?: File;
}

export interface AvatarBatchMatchReport {
  project: TopGanttProject;
  matchedMemberIds: string[];
  unmatchedMemberIds: string[];
  logoMatched: boolean;
  failedFiles: Array<{ filename: string; reason: string }>;
}

/**
 * Returns true if `value` is a safe embedded Base64 Data URL (`webp`, `png`, or `jpeg`).
 */
export function isEmbeddedDataUrl(value: string | null | undefined): boolean {
  return typeof value === "string" && SAFE_DATA_IMAGE_RE.test(value);
}

/**
 * Returns true if a file looks like a supported image asset by extension or MIME type.
 */
export function isSupportedImageFile(file: Pick<File, "name" | "type">): boolean {
  if (file.type && file.type.toLowerCase().startsWith("image/")) {
    return true;
  }
  return SUPPORTED_IMAGE_EXT_RE.test(file.name);
}

/**
 * Extracts the basename (ignoring folder paths) and stem without extension.
 */
export function splitFilename(rawName: string): {
  basename: string;
  stem: string;
} {
  const normalized = rawName.trim().replace(/\\/g, "/");
  const basename = normalized.split("/").pop() ?? normalized;
  const dotIdx = basename.lastIndexOf(".");
  const stem = dotIdx > 0 ? basename.slice(0, dotIdx) : basename;
  return {
    basename: basename.toLowerCase(),
    stem: stem.toLowerCase(),
  };
}

/**
 * Slugifies a member's display name for filename stem matching (e.g. "Sarah Chen" -> "sarah-chen").
 */
export function slugifyName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Counts members in a project whose avatar is not yet an embedded Base64 Data URL.
 */
export function countUnmatchedAvatars(project: TopGanttProject): number {
  return (project.members ?? []).filter((m) => !isEmbeddedDataUrl(m.avatar))
    .length;
}

/**
 * Tier 2 matcher: finds the best matching dropped image file for a member using
 * strict priority order:
 * 1. Case-insensitive exact filename match against `member.avatar`
 * 2. Case-insensitive filename stem match against `member.avatar`
 * 3. Case-insensitive stem match against `member.id` or slugified `member.name`
 *    when `member.avatar` is omitted/null.
 *
 * Returns `null` if `member.avatar` is already an embedded Base64 Data URL (Tier 1).
 */
export function matchImageFileForMember<T extends ImageFileEntry>(
  member: Member,
  files: readonly T[],
): T | null {
  if (isEmbeddedDataUrl(member.avatar) || files.length === 0) {
    return null;
  }

  const parsedFiles = files.map((entry) => ({
    entry,
    ...splitFilename(entry.name),
  }));

  if (member.avatar) {
    const target = splitFilename(member.avatar);

    // 2a. Exact filename match (case-insensitive)
    const exactMatch = parsedFiles.find((f) => f.basename === target.basename);
    if (exactMatch) {
      return exactMatch.entry;
    }

    // 2b. Filename stem match (case-insensitive)
    const stemMatch = parsedFiles.find((f) => f.stem === target.stem);
    if (stemMatch) {
      return stemMatch.entry;
    }

    return null;
  }

  // 2c. When member.avatar is omitted/null, match against member.id or slugified member.name
  const idTarget = member.id.trim().toLowerCase();
  const dashSlug = slugifyName(member.name);
  const underscoreSlug = dashSlug.replace(/-/g, "_");

  const idOrSlugMatch = parsedFiles.find(
    (f) =>
      f.stem === idTarget ||
      (dashSlug.length > 0 &&
        (f.stem === dashSlug || f.stem === underscoreSlug)),
  );
  return idOrSlugMatch ? idOrSlugMatch.entry : null;
}

/**
 * Matches a dropped image file against `project.logo` (exact filename then stem).
 */
export function matchImageFileForLogo<T extends ImageFileEntry>(
  logo: string | null | undefined,
  files: readonly T[],
): T | null {
  if (!logo || isEmbeddedDataUrl(logo) || files.length === 0) {
    return null;
  }

  const target = splitFilename(logo);
  const parsedFiles = files.map((entry) => ({
    entry,
    ...splitFilename(entry.name),
  }));

  const exact = parsedFiles.find((f) => f.basename === target.basename);
  if (exact) {
    return exact.entry;
  }
  const stem = parsedFiles.find((f) => f.stem === target.stem);
  return stem ? stem.entry : null;
}

function loadImageElement(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Failed to decode image file."));
    };
    img.src = url;
  });
}

/**
 * Computes aspect-preserving target canvas + source draw geometry for either
 * square `"cover"` center-cropping (member avatars) or `"contain"` fitting (project logos).
 */
export function computeRasterFitGeometry(
  srcWidth: number,
  srcHeight: number,
  maxWidth: number,
  maxHeight: number,
  fit: "cover" | "contain",
): {
  canvasWidth: number;
  canvasHeight: number;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
} {
  if (fit === "cover") {
    const cropSide = Math.min(srcWidth, srcHeight);
    return {
      canvasWidth: maxWidth,
      canvasHeight: maxHeight,
      sx: (srcWidth - cropSide) / 2,
      sy: (srcHeight - cropSide) / 2,
      sw: cropSide,
      sh: cropSide,
      dx: 0,
      dy: 0,
      dw: maxWidth,
      dh: maxHeight,
    };
  }

  const scale = Math.min(maxWidth / srcWidth, maxHeight / srcHeight, 1);
  const dw = Math.max(1, Math.round(srcWidth * scale));
  const dh = Math.max(1, Math.round(srcHeight * scale));
  return {
    canvasWidth: dw,
    canvasHeight: dh,
    sx: 0,
    sy: 0,
    sw: srcWidth,
    sh: srcHeight,
    dx: 0,
    dy: 0,
    dw,
    dh,
  };
}

/**
 * Decodes an uploaded image Blob/File and resizes it onto an offscreen `<canvas>`,
 * returning a WebP Base64 Data URL (with PNG fallback if WebP encoding is unsupported).
 * Neutralizes SVG script payloads and prevents tainted-canvas exports.
 */
export async function rasterizeImageToDataUrl(
  file: Blob,
  size: number = AVATAR_SIZE_PX,
  options: { fit?: "cover" | "contain"; maxHeight?: number } = {},
): Promise<string> {
  if (typeof document === "undefined") {
    throw new Error("Canvas rasterization requires a browser DOM environment.");
  }

  const fit = options.fit ?? "cover";
  const maxHeight = options.maxHeight ?? size;

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Unable to acquire 2D canvas context.");
  }

  let bitmap: ImageBitmap | null = null;
  let source: CanvasImageSource;
  let srcWidth: number;
  let srcHeight: number;

  if (typeof createImageBitmap === "function") {
    try {
      bitmap = await createImageBitmap(file);
      source = bitmap;
      srcWidth = bitmap.width;
      srcHeight = bitmap.height;
    } catch {
      const img = await loadImageElement(file);
      source = img;
      srcWidth = img.naturalWidth || img.width;
      srcHeight = img.naturalHeight || img.height;
    }
  } else {
    const img = await loadImageElement(file);
    source = img;
    srcWidth = img.naturalWidth || img.width;
    srcHeight = img.naturalHeight || img.height;
  }

  try {
    if (srcWidth <= 0 || srcHeight <= 0) {
      throw new Error("Image has zero width or height.");
    }

    const geom = computeRasterFitGeometry(
      srcWidth,
      srcHeight,
      size,
      maxHeight,
      fit,
    );
    canvas.width = geom.canvasWidth;
    canvas.height = geom.canvasHeight;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(
      source,
      geom.sx,
      geom.sy,
      geom.sw,
      geom.sh,
      geom.dx,
      geom.dy,
      geom.dw,
      geom.dh,
    );

    const webpUrl = canvas.toDataURL("image/webp", 0.85);
    if (webpUrl.startsWith("data:image/webp;base64,")) {
      return webpUrl;
    }
    return canvas.toDataURL("image/png");
  } finally {
    bitmap?.close();
  }
}

/**
 * Rasterizes a project logo preserving its original aspect ratio inside a 256×128 box.
 */
export async function rasterizeLogoToDataUrl(file: Blob): Promise<string> {
  return rasterizeImageToDataUrl(file, LOGO_MAX_WIDTH_PX, {
    fit: "contain",
    maxHeight: LOGO_MAX_HEIGHT_PX,
  });
}

/**
 * Runs batch matching and rasterization across all project members and `project.logo`
 * for a set of dropped image files.
 */
export async function applyBatchAvatarFiles(
  project: TopGanttProject,
  imageFiles: readonly File[],
  rasterizer: (file: Blob) => Promise<string> = rasterizeImageToDataUrl,
): Promise<AvatarBatchMatchReport> {
  const entries = imageFiles.map((file) => ({ name: file.name, file }));
  const rasterCache = new Map<File, Promise<string>>();

  const getRasterized = (file: File): Promise<string> => {
    let cached = rasterCache.get(file);
    if (!cached) {
      cached = rasterizer(file);
      rasterCache.set(file, cached);
    }
    return cached;
  };

  const matchedMemberIds: string[] = [];
  const unmatchedMemberIds: string[] = [];
  const failedFiles: Array<{ filename: string; reason: string }> = [];
  const recordedFailedFiles = new Set<string>();

  const recordFailure = (filename: string, err: unknown) => {
    if (recordedFailedFiles.has(filename)) {
      return;
    }
    recordedFailedFiles.add(filename);
    failedFiles.push({
      filename,
      reason:
        err instanceof Error ? err.message : "Failed to decode image file.",
    });
  };

  const updatedMembers = await Promise.all(
    (project.members ?? []).map(async (member) => {
      if (isEmbeddedDataUrl(member.avatar)) {
        matchedMemberIds.push(member.id);
        return member;
      }

      const match = matchImageFileForMember(member, entries);
      if (!match?.file) {
        unmatchedMemberIds.push(member.id);
        return member;
      }

      try {
        const dataUrl = await getRasterized(match.file);
        matchedMemberIds.push(member.id);
        return {
          ...member,
          avatar: dataUrl,
        };
      } catch (err) {
        recordFailure(match.file.name, err);
        unmatchedMemberIds.push(member.id);
        return member;
      }
    }),
  );

  let updatedLogo = project.project.logo ?? null;
  let logoMatched = isEmbeddedDataUrl(updatedLogo);
  if (!logoMatched && updatedLogo) {
    const logoFile = matchImageFileForLogo(updatedLogo, entries);
    if (logoFile?.file) {
      try {
        updatedLogo =
          rasterizer === rasterizeImageToDataUrl
            ? await rasterizeLogoToDataUrl(logoFile.file)
            : await getRasterized(logoFile.file);
        logoMatched = true;
      } catch (err) {
        recordFailure(logoFile.file.name, err);
      }
    }
  }

  return {
    project: {
      ...project,
      project: {
        ...project.project,
        logo: updatedLogo,
      },
      members: project.members ? updatedMembers : undefined,
    },
    matchedMemberIds,
    unmatchedMemberIds,
    logoMatched,
    failedFiles,
  };
}

/**
 * Tier 3: Uploads/replaces a single member's avatar with a rasterized 128x128 WebP/PNG Data URL.
 */
export async function updateMemberAvatar(
  project: TopGanttProject,
  memberId: string,
  file: Blob,
  rasterizer: (file: Blob) => Promise<string> = rasterizeImageToDataUrl,
): Promise<TopGanttProject> {
  const dataUrl = await rasterizer(file);
  return {
    ...project,
    members: (project.members ?? []).map((m) =>
      m.id === memberId ? { ...m, avatar: dataUrl } : m,
    ),
  };
}

/**
 * Clears a member's avatar back to `null` (reverts to deterministic initials fallback).
 */
export function clearMemberAvatar(
  project: TopGanttProject,
  memberId: string,
): TopGanttProject {
  return {
    ...project,
    members: (project.members ?? []).map((m) =>
      m.id === memberId ? { ...m, avatar: null } : m,
    ),
  };
}
