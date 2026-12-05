# Roadmap

Floodlight ships in layers. The skeleton in this repository is the app shell
(web + Electron, settings, i18n, search overlay, file browser). Features land
in this order:

## 1. Visual search overlay

A Spotlight-style floating window, summoned with a global shortcut, that ranks
files by meaning as well as keywords.

- Local EmbeddingGemma 2 (text GGUF for queries, multimodal projector for
  pictures / frames / audio windows)
- SQLite index: `files`, `segments` (768-d float16 vectors), FTS5 keywords
- Crawl folders the user chooses; skip hidden / system noise
- Photos, screenshots, PDFs, documents, audio, video frames + soundtrack
- Hybrid rank: cosine (z-scored per modality) + keyword coverage

## 2. Indexing that stays out of the way

- Helper process loads the model, embeds a batch, then quits
- Watch folders; re-embed on change; follow renames by inode
- Pause while the machine is busy; resume in the background
- On-disk location under the OS app-data directory

## 3. File manager

Replace the system file browser inside the app: sidebar locations, previews,
quick look, tags, bulk operations. Search stays one keystroke away.

## 4. Code search (opt-in)

A second SQLite file, query-prefixed, so source never mixes with photos.
Whole-line stretches titled with the repo-relative path.

## Not in v1

- Cloud sync of the index
- Accounts
- Sending file bytes off-device
