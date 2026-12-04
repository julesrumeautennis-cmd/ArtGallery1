# Andrew Rafacz Gallery

An interactive 3D tour of Juan Pablo Garza’s *The Door, the Table, and the Local Group* at Andrew Rafacz in Chicago. The tour includes the exhibition photographs, English artwork records, and a photo catalogue for devices without WebGL. [Original exhibition and artwork credits](https://andrewrafacz.com/exhibitions/juan-pablo-garza-2/)

## Run the gallery locally

With Node.js 24 and npm installed, run the following from the project directory.

```sh
npm ci
npm run dev
```

Open [the local preview](http://127.0.0.1:4176/).

## Test a change

```sh
npx playwright install --with-deps --only-shell chromium
npm test
```

The test command builds the production site, validates the photographs and 3D assets, and runs the visit in Chromium. The browser tests cover artwork details, zoom, 3D inspection, search, and the mobile photo catalogue.

## Delivery

GitHub Actions tests each branch push and each pull request against `main`. To merge, the branch must be up to date and **Build and test** must pass. After a merge, GitHub Actions tests the merged commit and attaches its preview ZIP to the run for 30 days. To generate a fresh archive, choose **Run workflow** on `main`. [Gallery CI/CD runs](https://github.com/julesrumeautennis-cmd/ArtGallery1/actions/workflows/gallery.yml)

To open a downloaded preview on macOS, extract the ZIP and open **Ouvrir Andrew Rafacz.command**. On any system with Python 3, serve the extracted files with the command below, then open the local preview link above.

```sh
python3 -m http.server 4176 --bind 127.0.0.1 --directory dist
```
