export const DEFAULT_DRIVE_FOLDER_NAME = 'Grand Line Vault - Tournaments';
const DRIVE_FOLDER_PREF_KEY = 'glv_drive_repo_folder_v1';
const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';

export interface DriveRepoFolder {
  id: string;
  name: string;
  webViewLink: string;
}

export interface DriveRepoFile {
  id: string;
  name: string;
  modifiedTime: string;
  sizeBytes: number;
  md5Checksum: string | null;
  webViewLink: string;
}

export class DriveAuthExpiredError extends Error {
  constructor(message = 'Your Google Drive session expired. Please reconnect to continue.') {
    super(message);
    this.name = 'DriveAuthExpiredError';
  }
}

function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export function getSavedDriveFolderPref(): DriveRepoFolder | null {
  try {
    const raw = window.localStorage.getItem(DRIVE_FOLDER_PREF_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DriveRepoFolder>;
    if (parsed && typeof parsed.id === 'string' && parsed.id.trim()) {
      return {
        id: parsed.id.trim(),
        name:
          typeof parsed.name === 'string' && parsed.name.trim()
            ? parsed.name.trim()
            : DEFAULT_DRIVE_FOLDER_NAME,
        webViewLink:
          typeof parsed.webViewLink === 'string' && parsed.webViewLink.trim()
            ? parsed.webViewLink.trim()
            : `https://drive.google.com/drive/folders/${parsed.id.trim()}`,
      };
    }
  } catch {
    // Ignore malformed preference
  }
  return null;
}

export function saveDriveFolderPref(folder: DriveRepoFolder): void {
  try {
    window.localStorage.setItem(DRIVE_FOLDER_PREF_KEY, JSON.stringify(folder));
  } catch {
    // Ignore storage quota issues
  }
}

export function clearDriveFolderPref(): void {
  try {
    window.localStorage.removeItem(DRIVE_FOLDER_PREF_KEY);
  } catch {
    // Ignore
  }
}

/**
 * Extracts a Google Drive folder ID from either a full Drive folder URL or a raw ID.
 */
export function parseDriveFolderIdFromInput(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  const folderUrlMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]{10,})/);
  if (folderUrlMatch) return folderUrlMatch[1];

  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (idParamMatch) return idParamMatch[1];

  if (/^[a-zA-Z0-9_-]{10,128}$/.test(trimmed)) {
    return trimmed;
  }

  return null;
}

async function driveFetch(
  url: string,
  accessToken: string,
  init?: RequestInit,
): Promise<Response> {
  const headers = new Headers(init?.headers);
  headers.set('Authorization', `Bearer ${accessToken}`);

  const response = await fetch(url, {
    ...init,
    headers,
  });

  if (response.status === 401) {
    throw new DriveAuthExpiredError();
  }

  if (!response.ok) {
    let detail = `Google Drive request failed (${response.status}).`;
    try {
      const body = (await response.json()) as {
        error?: { message?: string };
      };
      if (body?.error?.message) {
        detail = body.error.message;
      }
    } catch {
      // Ignore non-JSON error body
    }
    throw new Error(detail);
  }

  return response;
}

function normalizeFolder(raw: {
  id?: string;
  name?: string;
  webViewLink?: string;
}): DriveRepoFolder {
  const id = String(raw.id ?? '');
  return {
    id,
    name: String(raw.name ?? DEFAULT_DRIVE_FOLDER_NAME),
    webViewLink: raw.webViewLink || `https://drive.google.com/drive/folders/${id}`,
  };
}

function normalizeDriveFile(raw: {
  id?: string;
  name?: string;
  modifiedTime?: string;
  size?: string | number;
  md5Checksum?: string;
  webViewLink?: string;
}): DriveRepoFile {
  const id = String(raw.id ?? '');
  return {
    id,
    name: String(raw.name ?? 'tournaments.json'),
    modifiedTime: String(raw.modifiedTime ?? new Date().toISOString()),
    sizeBytes: Number(raw.size ?? 0) || 0,
    md5Checksum: typeof raw.md5Checksum === 'string' ? raw.md5Checksum : null,
    webViewLink: raw.webViewLink || `https://drive.google.com/file/d/${id}/view`,
  };
}

export async function getDriveFolderMetadata(
  accessToken: string,
  folderId: string,
): Promise<DriveRepoFolder | null> {
  const params = new URLSearchParams({
    fields: 'id,name,mimeType,trashed,webViewLink',
    supportsAllDrives: 'true',
  });
  try {
    const res = await driveFetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(folderId)}?${params.toString()}`,
      accessToken,
    );
    const data = (await res.json()) as {
      id?: string;
      name?: string;
      mimeType?: string;
      trashed?: boolean;
      webViewLink?: string;
    };
    if (
      !data.id ||
      data.trashed ||
      data.mimeType !== 'application/vnd.google-apps.folder'
    ) {
      return null;
    }
    return normalizeFolder(data);
  } catch (err) {
    if (err instanceof DriveAuthExpiredError) throw err;
    return null;
  }
}

export async function findOrCreateDefaultRepoFolder(
  accessToken: string,
  folderName = DEFAULT_DRIVE_FOLDER_NAME,
): Promise<DriveRepoFolder> {
  const escaped = escapeDriveQueryValue(folderName);
  const query = `name = '${escaped}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  const params = new URLSearchParams({
    q: query,
    fields: 'files(id,name,webViewLink)',
    orderBy: 'modifiedTime desc',
    pageSize: '10',
    includeItemsFromAllDrives: 'true',
    supportsAllDrives: 'true',
  });

  const listRes = await driveFetch(
    `${DRIVE_API_BASE}/files?${params.toString()}`,
    accessToken,
  );
  const listData = (await listRes.json()) as {
    files?: Array<{ id?: string; name?: string; webViewLink?: string }>;
  };

  if (Array.isArray(listData.files) && listData.files.length > 0 && listData.files[0].id) {
    const existing = normalizeFolder(listData.files[0]);
    saveDriveFolderPref(existing);
    return existing;
  }

  const createParams = new URLSearchParams({
    fields: 'id,name,webViewLink',
  });
  const createRes = await driveFetch(
    `${DRIVE_API_BASE}/files?${createParams.toString()}`,
    accessToken,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: folderName,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    },
  );
  const created = (await createRes.json()) as {
    id?: string;
    name?: string;
    webViewLink?: string;
  };
  const folder = normalizeFolder(created);
  saveDriveFolderPref(folder);
  return folder;
}

export async function listDriveFolders(
  accessToken: string,
): Promise<DriveRepoFolder[]> {
  const params = new URLSearchParams({
    q: "mimeType = 'application/vnd.google-apps.folder' and trashed = false",
    fields: 'files(id,name,webViewLink)',
    orderBy: 'modifiedTime desc',
    pageSize: '50',
    includeItemsFromAllDrives: 'true',
    supportsAllDrives: 'true',
  });

  const res = await driveFetch(
    `${DRIVE_API_BASE}/files?${params.toString()}`,
    accessToken,
  );
  const data = (await res.json()) as {
    files?: Array<{ id?: string; name?: string; webViewLink?: string }>;
  };
  return (data.files ?? [])
    .filter((f) => Boolean(f.id))
    .map((f) => normalizeFolder(f));
}

export async function listRepoJsonFiles(
  accessToken: string,
  folderId: string,
): Promise<DriveRepoFile[]> {
  const escapedId = escapeDriveQueryValue(folderId);
  const query = `'${escapedId}' in parents and trashed = false and mimeType != 'application/vnd.google-apps.folder' and (mimeType = 'application/json' or name contains '.json')`;
  const params = new URLSearchParams({
    q: query,
    fields: 'files(id,name,modifiedTime,size,md5Checksum,webViewLink)',
    orderBy: 'modifiedTime desc',
    pageSize: '100',
    includeItemsFromAllDrives: 'true',
    supportsAllDrives: 'true',
  });

  const res = await driveFetch(
    `${DRIVE_API_BASE}/files?${params.toString()}`,
    accessToken,
  );
  const data = (await res.json()) as {
    files?: Array<{
      id?: string;
      name?: string;
      modifiedTime?: string;
      size?: string | number;
      md5Checksum?: string;
      webViewLink?: string;
    }>;
  };

  return (data.files ?? [])
    .filter((f) => Boolean(f.id) && String(f.name ?? '').toLowerCase().endsWith('.json'))
    .map((f) => normalizeDriveFile(f));
}

export async function downloadDriveJsonFile(
  accessToken: string,
  fileId: string,
): Promise<string> {
  const params = new URLSearchParams({
    alt: 'media',
    supportsAllDrives: 'true',
  });
  const res = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?${params.toString()}`,
    accessToken,
  );
  return await res.text();
}

export async function uploadJsonToDriveFolder(
  accessToken: string,
  folderId: string,
  fileName: string,
  jsonText: string,
  existingFileId?: string,
): Promise<DriveRepoFile> {
  const safeName = fileName.trim().toLowerCase().endsWith('.json')
    ? fileName.trim()
    : `${fileName.trim() || 'tournaments'}.json`;

  const metadata = existingFileId
    ? { name: safeName, mimeType: 'application/json' }
    : { name: safeName, mimeType: 'application/json', parents: [folderId] };

  const boundary = `glv_drive_boundary_${Date.now().toString(36)}`;
  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${jsonText}\r\n` +
    `--${boundary}--`;

  const params = new URLSearchParams({
    uploadType: 'multipart',
    fields: 'id,name,modifiedTime,size,md5Checksum,webViewLink',
    supportsAllDrives: 'true',
  });

  const url = existingFileId
    ? `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(existingFileId)}?${params.toString()}`
    : `${DRIVE_UPLOAD_BASE}/files?${params.toString()}`;

  const res = await driveFetch(url, accessToken, {
    method: existingFileId ? 'PATCH' : 'POST',
    headers: {
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body,
  });

  const data = (await res.json()) as {
    id?: string;
    name?: string;
    modifiedTime?: string;
    size?: string | number;
    md5Checksum?: string;
    webViewLink?: string;
  };
  return normalizeDriveFile(data);
}

export async function deleteDriveFile(
  accessToken: string,
  fileId: string,
): Promise<void> {
  const params = new URLSearchParams({
    supportsAllDrives: 'true',
  });
  await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?${params.toString()}`,
    accessToken,
    {
      method: 'DELETE',
    },
  );
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

export function formatDriveTimestamp(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
