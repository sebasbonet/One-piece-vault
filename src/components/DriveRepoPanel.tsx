import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CircleAlert,
  CloudUpload,
  Download,
  ExternalLink,
  FolderOpen,
  FolderSync,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  clearDriveAccessToken,
  connectGoogleDrive,
  getDriveAccessToken,
  subscribeDriveTokenChange,
} from '../firebase';
import {
  DEFAULT_DRIVE_FOLDER_NAME,
  deleteDriveFile,
  downloadDriveJsonFile,
  DriveAuthExpiredError,
  findOrCreateDefaultRepoFolder,
  formatBytes,
  formatDriveTimestamp,
  getDriveFolderMetadata,
  getSavedDriveFolderPref,
  listDriveFolders,
  listRepoJsonFiles,
  parseDriveFolderIdFromInput,
  saveDriveFolderPref,
  uploadJsonToDriveFolder,
  type DriveRepoFile,
  type DriveRepoFolder,
} from '../services/googleDriveRepoService';
import {
  isoToLocalDateString,
  parseTournamentJsonPayload,
  serializeBatchToTournamentJson,
  type DriveBatchProvenance,
  type StoredTournamentBatch,
  type UploadedTournamentDeck,
} from '../utils/tournamentJsonParser';

export type DriveFileSyncStatus = 'new' | 'updated' | 'applied';

export interface DriveApplyPayload {
  file: DriveRepoFile;
  decks: UploadedTournamentDeck[];
  uploadDate: string;
}

export interface PendingLocalPushRequest {
  batch: StoredTournamentBatch;
  nonce: number;
}

interface DriveRepoPanelProps {
  localBatches: StoredTournamentBatch[];
  onApplyDriveFile: (payload: DriveApplyPayload) => {
    addedCount: number;
    skippedDuplicates: number;
    wasRevisionUpdate: boolean;
  };
  onLinkLocalBatchToDrive: (
    batchId: string,
    provenance: DriveBatchProvenance,
    fileName: string,
  ) => void;
  onReportFeedback: (message: string) => void;
  onClose: () => void;
  pendingLocalPush?: PendingLocalPushRequest | null;
  onConsumePendingLocalPush?: () => void;
  onPendingCountChange?: (count: number | null) => void;
}

interface PendingOverwriteState {
  fileName: string;
  jsonText: string;
  existingFile: DriveRepoFile;
  /** If triggered from pushing an existing local batch, link it after upload; otherwise also apply locally. */
  localBatchId?: string;
  applyLocallyAfterUpload: boolean;
}

function makeCopyFileName(originalName: string, existingNamesLower: Set<string>): string {
  const base = originalName.replace(/\.json$/i, '');
  const stamp = new Date().toISOString().slice(0, 10);
  let candidate = `${base}_${stamp}.json`;
  let counter = 2;
  while (existingNamesLower.has(candidate.toLowerCase())) {
    candidate = `${base}_${stamp}_${counter}.json`;
    counter += 1;
  }
  return candidate;
}

function getFileStatus(
  file: DriveRepoFile,
  localBatches: StoredTournamentBatch[],
): { status: DriveFileSyncStatus; matchedBatch: StoredTournamentBatch | null } {
  const byId = localBatches.find((b) => !b.isDefaultSample && b.driveFileId === file.id);
  if (byId) {
    const sameChecksum =
      Boolean(file.md5Checksum) &&
      Boolean(byId.driveMd5Checksum) &&
      file.md5Checksum === byId.driveMd5Checksum;
    const sameModTime =
      Boolean(byId.driveModifiedTime) && byId.driveModifiedTime === file.modifiedTime;
    if (sameChecksum || sameModTime) {
      return { status: 'applied', matchedBatch: byId };
    }
    return { status: 'updated', matchedBatch: byId };
  }

  const byName = localBatches.find(
    (b) =>
      !b.isDefaultSample &&
      !b.driveFileId &&
      b.fileName.toLowerCase() === file.name.toLowerCase(),
  );
  if (byName) {
    return { status: 'updated', matchedBatch: byName };
  }

  return { status: 'new', matchedBatch: null };
}

export function DriveRepoPanel({
  localBatches,
  onApplyDriveFile,
  onLinkLocalBatchToDrive,
  onReportFeedback,
  onClose,
  pendingLocalPush,
  onConsumePendingLocalPush,
  onPendingCountChange,
}: DriveRepoPanelProps) {
  const [accessToken, setAccessToken] = useState<string | null>(() => getDriveAccessToken());
  const [connecting, setConnecting] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [folder, setFolder] = useState<DriveRepoFolder | null>(() => getSavedDriveFolderPref());
  const [files, setFiles] = useState<DriveRepoFile[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  // Folder switcher state
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);
  const [availableFolders, setAvailableFolders] = useState<DriveRepoFolder[]>([]);
  const [loadingFolders, setLoadingFolders] = useState(false);
  const [customFolderInput, setCustomFolderInput] = useState('');

  // Row / bulk action states
  const [busyFileId, setBusyFileId] = useState<string | null>(null);
  const [applyingAllProgress, setApplyingAllProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const [uploadingToDrive, setUploadingToDrive] = useState(false);

  // Explicit confirmation modals for mutating Drive actions
  const [overwriteModal, setOverwriteModal] = useState<PendingOverwriteState | null>(null);
  const [deleteModalFile, setDeleteModalFile] = useState<DriveRepoFile | null>(null);
  const [deletingFileId, setDeletingFileId] = useState<string | null>(null);

  const driveUploadInputRef = useRef<HTMLInputElement | null>(null);
  const lastHandledPushNonceRef = useRef<number>(0);

  // Stay synced with in-memory token updates (e.g. sign-out or main login)
  useEffect(() => {
    return subscribeDriveTokenChange((nextToken) => {
      setAccessToken(nextToken);
      if (!nextToken) {
        setFiles([]);
      }
    });
  }, []);

  const handleAuthExpired = useCallback((message?: string) => {
    clearDriveAccessToken();
    setAccessToken(null);
    setFiles([]);
    setAuthNotice(
      message || 'Your Google Drive session expired. Sign in with Google again to reconnect.',
    );
  }, []);

  const loadFolderAndFiles = useCallback(
    async (token: string, preferredFolder?: DriveRepoFolder | null) => {
      setLoadingList(true);
      setErrorText(null);
      try {
        let activeFolder: DriveRepoFolder | null = null;
        const candidate = preferredFolder !== undefined ? preferredFolder : getSavedDriveFolderPref();

        if (candidate?.id) {
          activeFolder = await getDriveFolderMetadata(token, candidate.id);
        }
        if (!activeFolder) {
          activeFolder = await findOrCreateDefaultRepoFolder(token, DEFAULT_DRIVE_FOLDER_NAME);
        } else {
          saveDriveFolderPref(activeFolder);
        }

        setFolder(activeFolder);
        const repoFiles = await listRepoJsonFiles(token, activeFolder.id);
        setFiles(repoFiles);
      } catch (err) {
        if (err instanceof DriveAuthExpiredError) {
          handleAuthExpired(err.message);
        } else {
          setErrorText(
            err instanceof Error
              ? err.message
              : 'Unable to load files from your Google Drive folder.',
          );
        }
      } finally {
        setLoadingList(false);
      }
    },
    [handleAuthExpired],
  );

  // Auto-load folder contents whenever a valid in-memory token is available
  useEffect(() => {
    if (!accessToken) {
      onPendingCountChange?.(null);
      return;
    }
    void loadFolderAndFiles(accessToken);
  }, [accessToken, loadFolderAndFiles, onPendingCountChange]);

  const fileRows = useMemo(() => {
    return files.map((file) => {
      const { status, matchedBatch } = getFileStatus(file, localBatches);
      return { file, status, matchedBatch };
    });
  }, [files, localBatches]);

  const pendingRows = useMemo(
    () => fileRows.filter((row) => row.status === 'new' || row.status === 'updated'),
    [fileRows],
  );

  useEffect(() => {
    if (accessToken) {
      onPendingCountChange?.(pendingRows.length);
    } else {
      onPendingCountChange?.(null);
    }
  }, [accessToken, pendingRows.length, onPendingCountChange]);

  const handleConnectDrive = async () => {
    setConnecting(true);
    setAuthNotice(null);
    setErrorText(null);
    try {
      const token = await connectGoogleDrive();
      setAccessToken(token);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Sign-in was cancelled or blocked. Please allow pop-ups and try again.';
      setAuthNotice(message);
    } finally {
      setConnecting(false);
    }
  };

  const handleOpenFolderPicker = async () => {
    if (!accessToken) return;
    const nextOpen = !folderPickerOpen;
    setFolderPickerOpen(nextOpen);
    if (!nextOpen) return;

    setLoadingFolders(true);
    setErrorText(null);
    try {
      const list = await listDriveFolders(accessToken);
      setAvailableFolders(list);
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        handleAuthExpired(err.message);
      } else {
        setErrorText(
          err instanceof Error ? err.message : 'Unable to list Google Drive folders.',
        );
      }
    } finally {
      setLoadingFolders(false);
    }
  };

  const handleSelectFolder = async (nextFolder: DriveRepoFolder) => {
    if (!accessToken) return;
    saveDriveFolderPref(nextFolder);
    setFolder(nextFolder);
    setFolderPickerOpen(false);
    setCustomFolderInput('');
    await loadFolderAndFiles(accessToken, nextFolder);
  };

  const handleApplyCustomFolderUrl = async () => {
    if (!accessToken) return;
    const parsedId = parseDriveFolderIdFromInput(customFolderInput);
    if (!parsedId) {
      setErrorText(
        'Enter a valid Google Drive folder URL (e.g. https://drive.google.com/drive/folders/...) or folder ID.',
      );
      return;
    }

    setLoadingList(true);
    setErrorText(null);
    try {
      const meta = await getDriveFolderMetadata(accessToken, parsedId);
      if (!meta) {
        setErrorText('Could not access that Google Drive folder. Check the link and permissions.');
        setLoadingList(false);
        return;
      }
      await handleSelectFolder(meta);
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        handleAuthExpired(err.message);
      } else {
        setErrorText(err instanceof Error ? err.message : 'Unable to open that Drive folder.');
      }
      setLoadingList(false);
    }
  };

  const handleUseDefaultFolder = async () => {
    if (!accessToken) return;
    setFolderPickerOpen(false);
    setLoadingList(true);
    setErrorText(null);
    try {
      const def = await findOrCreateDefaultRepoFolder(accessToken, DEFAULT_DRIVE_FOLDER_NAME);
      setFolder(def);
      const repoFiles = await listRepoJsonFiles(accessToken, def.id);
      setFiles(repoFiles);
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        handleAuthExpired(err.message);
      } else {
        setErrorText(err instanceof Error ? err.message : 'Unable to open default Drive folder.');
      }
    } finally {
      setLoadingList(false);
    }
  };

  const applySingleDriveFile = async (
    file: DriveRepoFile,
    silent = false,
  ): Promise<{ ok: boolean; addedCount: number; skippedDuplicates: number; error?: string }> => {
    if (!accessToken) {
      return { ok: false, addedCount: 0, skippedDuplicates: 0, error: 'Not connected to Google Drive.' };
    }

    setBusyFileId(file.id);
    if (!silent) setErrorText(null);

    try {
      const rawText = await downloadDriveJsonFile(accessToken, file.id);
      const parsedJson = JSON.parse(rawText);
      const { decks, error } = parseTournamentJsonPayload(parsedJson);
      if (error || decks.length === 0) {
        const msg = `${file.name}: ${error || 'No valid decklists found.'}`;
        if (!silent) setErrorText(msg);
        return { ok: false, addedCount: 0, skippedDuplicates: 0, error: msg };
      }

      const uploadDate = isoToLocalDateString(file.modifiedTime);
      const res = onApplyDriveFile({ file, decks, uploadDate });

      if (!silent) {
        const verb = res.wasRevisionUpdate ? 'Updated' : 'Applied';
        const dupNote =
          res.skippedDuplicates > 0
            ? ` (${res.skippedDuplicates} duplicate${res.skippedDuplicates === 1 ? '' : 's'} skipped)`
            : '';
        onReportFeedback(
          res.addedCount > 0
            ? `${verb} ${file.name} from Google Drive (+${res.addedCount} lists${dupNote}).`
            : `${file.name} is already up to date in your local archive${dupNote}.`,
        );
      }

      return {
        ok: true,
        addedCount: res.addedCount,
        skippedDuplicates: res.skippedDuplicates,
      };
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        handleAuthExpired(err.message);
        return { ok: false, addedCount: 0, skippedDuplicates: 0, error: err.message };
      }
      const msg =
        err instanceof SyntaxError
          ? `${file.name} is not valid JSON.`
          : err instanceof Error
            ? `${file.name}: ${err.message}`
            : `Failed to download ${file.name}.`;
      if (!silent) setErrorText(msg);
      return { ok: false, addedCount: 0, skippedDuplicates: 0, error: msg };
    } finally {
      setBusyFileId(null);
    }
  };

  const handleApplyAllNew = async () => {
    if (!accessToken || pendingRows.length === 0 || applyingAllProgress) return;
    setErrorText(null);
    const targets = pendingRows.map((r) => r.file);
    setApplyingAllProgress({ current: 0, total: targets.length });

    let appliedFiles = 0;
    let totalAdded = 0;
    let totalSkipped = 0;
    const errors: string[] = [];

    for (let i = 0; i < targets.length; i++) {
      setApplyingAllProgress({ current: i + 1, total: targets.length });
      const res = await applySingleDriveFile(targets[i], true);
      if (res.ok) {
        appliedFiles += 1;
        totalAdded += res.addedCount;
        totalSkipped += res.skippedDuplicates;
      } else if (res.error) {
        errors.push(res.error);
        if (!getDriveAccessToken()) break;
      }
    }

    setApplyingAllProgress(null);

    if (errors.length > 0) {
      setErrorText(errors.join(' · '));
    }
    if (appliedFiles > 0) {
      const dupNote =
        totalSkipped > 0
          ? `, ${totalSkipped} duplicate${totalSkipped === 1 ? '' : 's'} skipped`
          : '';
      onReportFeedback(
        `Applied ${appliedFiles} ${appliedFiles === 1 ? 'file' : 'files'} from Google Drive (+${totalAdded} new lists${dupNote}).`,
      );
    }
  };

  const executeDriveUpload = useCallback(
    async (
      fileName: string,
      jsonText: string,
      options: {
        existingFileId?: string;
        localBatchId?: string;
        applyLocallyAfterUpload: boolean;
      },
    ) => {
      const token = getDriveAccessToken();
      if (!token || !folder) return;

      setUploadingToDrive(true);
      setErrorText(null);
      try {
        const uploaded = await uploadJsonToDriveFolder(
          token,
          folder.id,
          fileName,
          jsonText,
          options.existingFileId,
        );

        // Update local repo list immediately
        setFiles((prev) => {
          const filtered = prev.filter((f) => f.id !== uploaded.id);
          return [uploaded, ...filtered];
        });

        if (options.localBatchId) {
          onLinkLocalBatchToDrive(
            options.localBatchId,
            {
              driveFileId: uploaded.id,
              driveModifiedTime: uploaded.modifiedTime,
              driveMd5Checksum: uploaded.md5Checksum,
            },
            uploaded.name,
          );
          onReportFeedback(
            `Published ${uploaded.name} to Google Drive (${folder.name}) — ready to apply on other devices.`,
          );
        } else if (options.applyLocallyAfterUpload) {
          const parsedJson = JSON.parse(jsonText);
          const { decks } = parseTournamentJsonPayload(parsedJson);
          if (decks.length > 0) {
            const res = onApplyDriveFile({
              file: uploaded,
              decks,
              uploadDate: isoToLocalDateString(uploaded.modifiedTime),
            });
            onReportFeedback(
              `Uploaded ${uploaded.name} to Google Drive and applied locally (+${res.addedCount} new lists).`,
            );
          } else {
            onReportFeedback(`Uploaded ${uploaded.name} to Google Drive.`);
          }
        }
      } catch (err) {
        if (err instanceof DriveAuthExpiredError) {
          handleAuthExpired(err.message);
        } else {
          setErrorText(
            err instanceof Error ? err.message : `Unable to upload ${fileName} to Google Drive.`,
          );
        }
      } finally {
        setUploadingToDrive(false);
      }
    },
    [folder, handleAuthExpired, onApplyDriveFile, onLinkLocalBatchToDrive, onReportFeedback],
  );

  const stageUploadWithOverwriteCheck = useCallback(
    async (
      fileName: string,
      jsonText: string,
      options: { localBatchId?: string; applyLocallyAfterUpload: boolean },
    ) => {
      // Validate JSON before touching Google Drive
      try {
        const parsedJson = JSON.parse(jsonText);
        const { decks, error } = parseTournamentJsonPayload(parsedJson);
        if (error || decks.length === 0) {
          setErrorText(`${fileName}: ${error || 'JSON contains no valid tournament decklists.'}`);
          return;
        }
      } catch {
        setErrorText(`${fileName} is not valid JSON.`);
        return;
      }

      const normalizedTarget = fileName.trim().toLowerCase().endsWith('.json')
        ? fileName.trim()
        : `${fileName.trim()}.json`;

      const existing = files.find(
        (f) => f.name.toLowerCase() === normalizedTarget.toLowerCase(),
      );

      if (existing) {
        setOverwriteModal({
          fileName: normalizedTarget,
          jsonText,
          existingFile: existing,
          localBatchId: options.localBatchId,
          applyLocallyAfterUpload: options.applyLocallyAfterUpload,
        });
        return;
      }

      await executeDriveUpload(normalizedTarget, jsonText, options);
    },
    [executeDriveUpload, files],
  );

  // Handle "Push to Drive" triggered from Uploads drawer in TournamentsView
  useEffect(() => {
    if (
      !pendingLocalPush ||
      pendingLocalPush.nonce === lastHandledPushNonceRef.current ||
      !accessToken ||
      !folder ||
      loadingList
    ) {
      return;
    }

    lastHandledPushNonceRef.current = pendingLocalPush.nonce;
    const { batch } = pendingLocalPush;
    onConsumePendingLocalPush?.();

    const jsonText = serializeBatchToTournamentJson(batch);
    void stageUploadWithOverwriteCheck(batch.fileName, jsonText, {
      localBatchId: batch.id,
      applyLocallyAfterUpload: false,
    });
  }, [
    pendingLocalPush,
    accessToken,
    folder,
    loadingList,
    onConsumePendingLocalPush,
    stageUploadWithOverwriteCheck,
  ]);

  const handleDriveFilePicked = async (fileList: FileList | null) => {
    const picked = fileList ? Array.from(fileList) : [];
    try {
      for (const file of picked) {
        const text = await file.text();
        await stageUploadWithOverwriteCheck(file.name, text, {
          applyLocallyAfterUpload: true,
        });
      }
    } catch {
      setErrorText('Unable to read the selected JSON file.');
    } finally {
      if (driveUploadInputRef.current) {
        driveUploadInputRef.current.value = '';
      }
    }
  };

  const handleConfirmOverwrite = async () => {
    if (!overwriteModal) return;
    const pending = overwriteModal;
    setOverwriteModal(null);
    await executeDriveUpload(pending.fileName, pending.jsonText, {
      existingFileId: pending.existingFile.id,
      localBatchId: pending.localBatchId,
      applyLocallyAfterUpload: pending.applyLocallyAfterUpload,
    });
  };

  const handleSaveAsNewCopy = async () => {
    if (!overwriteModal) return;
    const pending = overwriteModal;
    setOverwriteModal(null);
    const existingNames = new Set(files.map((f) => f.name.toLowerCase()));
    const copyName = makeCopyFileName(pending.fileName, existingNames);
    await executeDriveUpload(copyName, pending.jsonText, {
      localBatchId: pending.localBatchId,
      applyLocallyAfterUpload: pending.applyLocallyAfterUpload,
    });
  };

  const handleConfirmDeleteDriveFile = async () => {
    if (!deleteModalFile || !accessToken) return;
    const target = deleteModalFile;
    setDeletingFileId(target.id);
    setErrorText(null);
    try {
      await deleteDriveFile(accessToken, target.id);
      setFiles((prev) => prev.filter((f) => f.id !== target.id));
      setDeleteModalFile(null);
      onReportFeedback(`Deleted ${target.name} from Google Drive.`);
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        setDeleteModalFile(null);
        handleAuthExpired(err.message);
      } else {
        setErrorText(
          err instanceof Error ? err.message : `Unable to delete ${target.name} from Google Drive.`,
        );
      }
    } finally {
      setDeletingFileId(null);
    }
  };

  const unpushedLocalBatches = useMemo(
    () => localBatches.filter((b) => !b.isDefaultSample && !b.driveFileId),
    [localBatches],
  );

  return (
    <section className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
      <input
        ref={driveUploadInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => handleDriveFilePicked(e.target.files)}
      />

      {/* Panel Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <FolderSync className="w-4 h-4 text-[#C81E2B] shrink-0" />
            <h2 className="text-sm sm:text-base font-display font-bold text-slate-900 dark:text-white truncate">
              Google Drive Tournament Repository
            </h2>
          </div>
          {accessToken && folder ? (
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-medium text-slate-700 dark:text-slate-200">
                {folder.name}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {files.length} {files.length === 1 ? 'JSON file' : 'JSON files'}
              </span>
              {pendingRows.length > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-sky-700 dark:text-sky-400">
                    {pendingRows.length} ready to apply
                  </span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <a
                href={folder.webViewLink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-[#C81E2B] dark:hover:text-rose-400 underline-offset-2 hover:underline"
              >
                <span>Open in Drive</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Store tournament JSONs in a shared Google Drive folder and apply updates on any device.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {accessToken && (
            <>
              {pendingRows.length > 0 && (
                <button
                  type="button"
                  disabled={Boolean(applyingAllProgress) || loadingList}
                  onClick={handleApplyAllNew}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#C81E2B] hover:bg-[#A81622] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60 transition-colors"
                >
                  {applyingAllProgress ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span className="tabular-nums">
                        Applying {applyingAllProgress.current}/{applyingAllProgress.total}
                      </span>
                    </>
                  ) : (
                    <>
                      <Download className="w-3.5 h-3.5" />
                      <span className="tabular-nums">Apply All New ({pendingRows.length})</span>
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                disabled={uploadingToDrive || !folder}
                onClick={() => driveUploadInputRef.current?.click()}
                className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60 transition-colors"
              >
                {uploadingToDrive ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                <span>Upload to Drive</span>
              </button>

              <button
                type="button"
                onClick={handleOpenFolderPicker}
                className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Folder</span>
              </button>

              <button
                type="button"
                disabled={loadingList}
                onClick={() => accessToken && void loadFolderAndFiles(accessToken, folder)}
                aria-label="Refresh Google Drive repository"
                className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center shrink-0 disabled:opacity-60 transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Google Drive repository"
            className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Disconnected / Connect Google Drive Card */}
      {!accessToken ? (
        <div className="py-5 px-3 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1.5 max-w-xl">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Connect Google Drive to browse and apply tournament JSONs
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Sign in with Google to access your{' '}
              <span className="font-medium text-slate-700 dark:text-slate-200">
                {folder?.name || DEFAULT_DRIVE_FOLDER_NAME}
              </span>{' '}
              folder in Google Drive. Upload JSON exports from inside the app or drop them directly into Google Drive, then apply new or updated files on any device.
            </p>
            {authNotice && (
              <p className="text-xs text-amber-700 dark:text-amber-300 flex items-center gap-1.5 pt-1">
                <CircleAlert className="w-3.5 h-3.5 shrink-0" />
                <span>{authNotice}</span>
              </p>
            )}
          </div>

          <button
            type="button"
            disabled={connecting}
            onClick={handleConnectDrive}
            className="min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-sm font-medium inline-flex items-center justify-center gap-3 shadow-xs transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            {connecting ? (
              <Loader2 className="w-4 h-4 animate-spin text-slate-600 dark:text-slate-300" />
            ) : (
              <svg
                version="1.1"
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 48 48"
                className="w-4 h-4 shrink-0"
                aria-hidden="true"
              >
                <path
                  fill="#EA4335"
                  d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                />
                <path
                  fill="#4285F4"
                  d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                />
                <path
                  fill="#FBBC05"
                  d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                />
                <path
                  fill="#34A853"
                  d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                />
                <path fill="none" d="M0 0h48v48H0z" />
              </svg>
            )}
            <span>{connecting ? 'Connecting...' : 'Sign in with Google'}</span>
          </button>
        </div>
      ) : (
        <>
          {/* Folder Switcher Panel */}
          {folderPickerOpen && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  Choose Google Drive Repository Folder
                </div>
                <button
                  type="button"
                  onClick={handleUseDefaultFolder}
                  className="text-xs font-medium text-[#C81E2B] hover:underline text-left sm:text-right"
                >
                  Use default ({DEFAULT_DRIVE_FOLDER_NAME})
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Select from your Google Drive folders
                  </label>
                  <select
                    disabled={loadingFolders}
                    value={folder?.id ?? ''}
                    onChange={(e) => {
                      const picked = availableFolders.find((f) => f.id === e.target.value);
                      if (picked) void handleSelectFolder(picked);
                    }}
                    className="w-full min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30"
                  >
                    {loadingFolders ? (
                      <option value="">Loading folders...</option>
                    ) : (
                      <>
                        {folder && !availableFolders.some((f) => f.id === folder.id) && (
                          <option value={folder.id}>{folder.name}</option>
                        )}
                        {availableFolders.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                      </>
                    )}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Or paste a Drive folder link or ID
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={customFolderInput}
                      onChange={(e) => setCustomFolderInput(e.target.value)}
                      placeholder="https://drive.google.com/drive/folders/..."
                      className="flex-1 min-w-0 min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30"
                    />
                    <button
                      type="button"
                      disabled={!customFolderInput.trim()}
                      onClick={handleApplyCustomFolderUrl}
                      className="min-h-[40px] px-3 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      Use Folder
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Error banner */}
          {errorText && (
            <div
              role="alert"
              className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200 flex items-center justify-between gap-2"
            >
              <span className="flex items-center gap-2">
                <CircleAlert className="w-4 h-4 shrink-0" />
                <span>{errorText}</span>
              </span>
              <button
                type="button"
                onClick={() => setErrorText(null)}
                aria-label="Dismiss Drive error"
                className="text-rose-500 hover:text-rose-700"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Optional prompt to publish existing local-only uploads up to Google Drive */}
          {unpushedLocalBatches.length > 0 && !loadingList && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="text-xs text-slate-600 dark:text-slate-300">
                You have{' '}
                <strong className="font-semibold text-slate-900 dark:text-white">
                  {unpushedLocalBatches.length}{' '}
                  {unpushedLocalBatches.length === 1 ? 'local upload' : 'local uploads'}
                </strong>{' '}
                on this device not yet linked to Google Drive.
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {unpushedLocalBatches.slice(0, 2).map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    disabled={uploadingToDrive}
                    onClick={() => {
                      const jsonText = serializeBatchToTournamentJson(b);
                      void stageUploadWithOverwriteCheck(b.fileName, jsonText, {
                        localBatchId: b.id,
                        applyLocallyAfterUpload: false,
                      });
                    }}
                    className="min-h-[34px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <CloudUpload className="w-3.5 h-3.5 text-[#C81E2B]" />
                    <span className="max-w-[160px] truncate">Push {b.fileName}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Repository Files List */}
          {loadingList ? (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {[0, 1, 2].map((idx) => (
                <div
                  key={idx}
                  className="py-3 flex items-center justify-between gap-3 animate-pulse"
                >
                  <div className="space-y-1.5 flex-1 min-w-0">
                    <div className="h-3.5 w-52 rounded bg-slate-200 dark:bg-slate-800" />
                    <div className="h-3 w-40 rounded bg-slate-100 dark:bg-slate-800/60" />
                  </div>
                  <div className="h-9 w-24 rounded-xl bg-slate-200 dark:bg-slate-800 shrink-0" />
                </div>
              ))}
            </div>
          ) : fileRows.length === 0 ? (
            <div className="py-6 text-center space-y-2.5">
              <p className="text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200">
                No tournament JSON files in {folder?.name || DEFAULT_DRIVE_FOLDER_NAME} yet
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Upload a GumGum `.json` file here or drop `.json` files directly into this folder in Google Drive, then click Refresh from any device to apply them.
              </p>
              <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  disabled={uploadingToDrive}
                  onClick={() => driveUploadInputRef.current?.click()}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-[#C81E2B] hover:bg-[#A81622] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload First JSON to Drive</span>
                </button>
                {folder && (
                  <a
                    href={folder.webViewLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <span>Open Folder in Drive</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-80 overflow-y-auto">
              {fileRows.map(({ file, status, matchedBatch }) => {
                const isBusy = busyFileId === file.id;
                return (
                  <div
                    key={file.id}
                    className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <a
                          href={file.webViewLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-mono text-xs font-semibold text-slate-900 dark:text-white hover:text-[#C81E2B] dark:hover:text-rose-400 truncate"
                        >
                          {file.name}
                        </a>
                        {status === 'applied' && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Applied</span>
                          </span>
                        )}
                        {status === 'updated' && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400 shrink-0">
                            <RefreshCw className="w-3 h-3" />
                            <span>Updated</span>
                          </span>
                        )}
                        {status === 'new' && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-700 dark:text-sky-400 shrink-0">
                            <Download className="w-3 h-3" />
                            <span>New</span>
                          </span>
                        )}
                      </div>

                      <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span>Modified {formatDriveTimestamp(file.modifiedTime)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatBytes(file.sizeBytes)}</span>
                        {matchedBatch && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>
                              {matchedBatch.decks.length}{' '}
                              {matchedBatch.decks.length === 1 ? 'list' : 'lists'} local
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy || Boolean(applyingAllProgress)}
                        onClick={() => void applySingleDriveFile(file)}
                        className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors disabled:opacity-60 ${
                          status === 'new'
                            ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200'
                            : status === 'updated'
                              ? 'bg-amber-600 hover:bg-amber-700 text-white'
                              : 'border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {isBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {status === 'new'
                            ? 'Apply'
                            : status === 'updated'
                              ? 'Update'
                              : 'Re-apply'}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy || Boolean(applyingAllProgress)}
                        onClick={() => setDeleteModalFile(file)}
                        aria-label={`Delete ${file.name} from Google Drive`}
                        className="min-h-[36px] min-w-[36px] rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-400 hover:text-rose-600 hover:border-rose-300 dark:hover:border-rose-800 shrink-0 disabled:opacity-50 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Confirmation Modal 1: Overwrite Existing Drive File */}
      {overwriteModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="drive-overwrite-title"
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="max-w-md w-full bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3
                  id="drive-overwrite-title"
                  className="text-sm font-display font-bold text-slate-900 dark:text-white"
                >
                  Overwrite existing file in Google Drive?
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  <span className="font-mono font-semibold text-slate-900 dark:text-white">
                    {overwriteModal.fileName}
                  </span>{' '}
                  already exists in{' '}
                  <span className="font-medium">{folder?.name || DEFAULT_DRIVE_FOLDER_NAME}</span>{' '}
                  (last modified {formatDriveTimestamp(overwriteModal.existingFile.modifiedTime)}).
                  Overwriting will replace its contents in Google Drive and mark it as Updated on your other devices.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setOverwriteModal(null)}
                className="min-h-[40px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveAsNewCopy}
                className="min-h-[40px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Save as New Copy
              </button>
              <button
                type="button"
                onClick={handleConfirmOverwrite}
                className="min-h-[40px] px-3.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold whitespace-nowrap"
              >
                Overwrite File
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal 2: Delete File from Google Drive */}
      {deleteModalFile && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="drive-delete-title"
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="max-w-md w-full bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3
                  id="drive-delete-title"
                  className="text-sm font-display font-bold text-slate-900 dark:text-white"
                >
                  Delete file from Google Drive?
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Are you sure you want to permanently delete{' '}
                  <span className="font-mono font-semibold text-slate-900 dark:text-white">
                    {deleteModalFile.name}
                  </span>{' '}
                  from Google Drive? Decks already applied on this device will remain in your local archive unless you remove them in Uploads.
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={Boolean(deletingFileId)}
                onClick={() => setDeleteModalFile(null)}
                className="min-h-[40px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(deletingFileId)}
                onClick={handleConfirmDeleteDriveFile}
                className="min-h-[40px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
              >
                {deletingFileId ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>Delete from Drive</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
