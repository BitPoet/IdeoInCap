# IdeoInCap

A local browser tool for preparing Ideogram 4 inpaint training datasets.

## Run

Requires Node.js 20 or newer.

```powershell
npm start
```

Open [http://127.0.0.1:4173](http://127.0.0.1:4173), choose a dataset parent
folder, and create a dataset.

Alternatively, use `Start IdeoInCap.cmd` on Windows or
`./start-ideoincap.sh` on Linux and macOS to start the server and open the app.

## Dataset parent folder

IdeoInCap uses one global dataset parent folder. Select it from the **Storage
folder** control in the lower-left corner of the app. Every dataset created in
IdeoInCap is stored as a subdirectory inside this folder.

The selected path is saved locally in `.app-data/settings.json` and restored
when the server is started again. Changing the setting does not move existing
datasets; it switches the app to the datasets found under the newly selected
parent folder.

## Dataset layout

```text
Dataset title/
├── 1.png
├── 1.json
├── 2.png
├── 2.json
└── _controls/
    ├── 1.reference.png
    └── 2.reference.png
```

Training images receive consecutive numbers. Tiles are red when both companion
files are missing, orange when one is present, and green when the entry is
complete.

## Prompt format

The visual editor writes structured prompts using `high_level_description`,
`style_description`, and `compositional_deconstruction`. Elements use `type`,
`bbox`, and `desc`. Bounding boxes use `[y_min, x_min, y_max, x_max]`
coordinates normalized to the `0–1000` range.
