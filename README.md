# MyBookmark-Manager

I want to make a Anylinux-sharun based, https://github.com/pkgforge-dev/Anylinux-sharun, latest release available here https://github.com/pkgforge-dev/Anylinux-sharun/releases, appimage of a Website Bookmark Manager. 

This Website Bookmark Manager must have the following capabilities:

Graphical User Interface
Serves a local web UI for managing bookmarks
Includes Start/Stop Local Server and configurable port defaulting to 3000
Uses SQLite database on disk
Import/export of JSON, CSV, and Firefox-style HTML
Merge or prompt/replace conflict handling
Tagging of .urls
Optional Nextcloud sync via WebDAV
Export/pull + merge, with a plan to add incremental sync later


The Github repo layout is as follows:

MyBookmark-Manager/
  package.json
  package-lock.json           # strongly recommended
  vite.config.js              # or whatever your UI bundler uses
  src/
    main/                     # desktop/main process code (Electron/Tauri/etc) or node backend
    web/                      # web UI source (if separate)
    lib/                      # bookmark logic, import/export, merge logic, Nextcloud sync client
  public/
  scripts/
    package-with-sharun.sh
  build/                      # created by CI/build; packaging consumes this
    app/                      # “App root” copied into AppImage
      bin/
        bookmark-manager      # startup script (optional)
      resources/
        web/                  # built web UI static files (index.html, assets)
      server/                # your backend JS (if you ship it separately) or bundled backend
      db/                    # can be empty; real DB created at runtime via config path
      config/                # can include defaults; no secrets
  dist/                       # final artifacts (AppImage ends up here)
  .github/
    workflows/
      build-appimage.yml


I would like to use node.js rather than python

Provide me with a workflow yml file to build this portable bookmark application
