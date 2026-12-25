# EMS: Efficiency Measurement System

Software for data envelopment analysis (DEA) as a single HTML file. It runs without installation and
without a server. All computations take place on the user's computer with HiGHS (WebAssembly);
no data is uploaded.

EMS covers convex and nonconvex (FDH) technologies, four returns to scale, radial, additive,
maxAverage and minAverage distances in three orientations, superefficiency, weights
restrictions, non-discretionary factors, selection of DMUs, window analysis and Malmquist.

## Build and test

Requires Node.js 22.18 or later.

```
git clone https://github.com/holgerscheel/ems.git
cd ems
npm install
npm run build    # writes dist/ems.html, open it with a double click
npm run check    # type check
npm test         # takes about half a minute
```

## Structure

| Path | Content |
|---|---|
| `src/models` | the DEA models, written like their formulas; `technology.ts` holds the constraints they share |
| `src/lp` | modelling language (`model.ts`) and interface to HiGHS (`solve.ts`) |
| `src/dea` | evaluation of DMUs (`convex.ts`, `nonconvex.ts`), planning of runs, web workers |
| `src/data` | reading data and weights restrictions |
| `src/ui`, `src/main.ts` | user interface |
| `examples` | sample data and weights restrictions |
| `handbook` | the handbook: LaTeX source, pictures and the finished `ems-manual.pdf` |

`models`, `lp`, `data` and most of `dea` do not need a browser and also run in Node.js.

## Building the handbook

The PDF is part of the repository. After a change to `ems-manual.tex` or a picture, build it again
and commit it too. This needs a LaTeX distribution with KOMA-Script, for example TeX Live. Run
LaTeX three times, so that the table of contents and the references are correct:

```
cd handbook
pdflatex ems-manual.tex
pdflatex ems-manual.tex
pdflatex ems-manual.tex
```

## Adding a model

1. Add a file to `src/models`; `radial.ts` is a good template.
2. Register the model in `src/models/index.ts`.
3. For a new distance, extend `Distance` in `src/dea/types.ts` and the choices in `src/index.html`.
   If it should also work with FDH, add its gain in `src/dea/nonconvex.ts`.

Use `addTechnology()`: it provides the variables and shadow prices from which intensities,
slacks and weights are read. The columns of λ must not depend on the DMU under evaluation.
If a model violates this, the run stops with a message.

## Method

- The score is optimized first. Then the sum of the remaining slacks is maximized with the
  score held fixed.
- The LPs use data divided by the column means, so this second step does not depend on the
  units of measurement. Results are shown in the original units.
- Each LP starts with a few DMUs and grows only by those that improve the result. At the end,
  optimality is checked against all DMUs.
- FDH needs no LP: every DMU is tried as the benchmark.

## Conventions

- Scores: 0% means efficient for the non-oriented radial distance. The additive score is the sum
  of slacks in the units of the data file.
- maxAverage and minAverage with input or output orientation: the average runs over the
  measured side only.
- A DMU outside the technology ({X}) can score better than 100% without superefficiency. The
  Malmquist index needs these scores: in the example of the DEAP 2.1 guide (Coelli 1996),
  which this program reproduces, one of them is 1.333.
- Weights for a score "big" are scaled so that the weighted outputs of the DMU sum to 1 (or its
  weighted inputs, if all weighted outputs are 0). With these weights the ratio that the
  input-oriented score maximizes has the denominator 0.
- minAverage: the boundary is judged by discretionary factors with a positive value. A DMU that
  is on the boundary already gets the efficient score. Not available for FDH.
- FDH has no choice of returns to scale and no weights restrictions.
- Window analysis uses full windows only.
- Unmarked columns and unknown markers are reported as errors.
- "Solver log …" appears below the table when one DMU is selected. It is meant for solver
  problems, not for analyzing a DMU. It computes the DMU again and shows the log of HiGHS
  (`src/dea/diagnose.ts`, `src/lp/diagnosis.ts`). The LP file holds the LP of the first objective
  with the DMUs that matter, or the first LP that failed.
- If the solver gives up on a DMU for numerical reasons, its status is "solver failed". The status
  "undefined" means that there is no score by definition.
- Optimal weights and benchmarks need not be unique, so they can differ between solvers.

## Coming from EMS 1.3

The file format is the same. Results differ in three places: oriented maxAverage and minAverage
(EMS 1.3 also averaged over the other side, counted as 100%), DMUs outside the technology (EMS
1.3 cut their scores off at 100%) and the scale of the weights for a score "big". In the sheet
Malmquist of `examples/example.xlsx`, two scores that had been cut off are corrected to 48.56%
and 99.69%.

## Where the expected test results come from

| Test | Source |
|---|---|
| `ems13.test.ts` | results saved by EMS 1.3 with the solver BPMPD |
| `literature.test.ts` | textbook examples |
| `r-packages.test.ts` | `make_r_reference.R`, which runs the R packages Benchmarking and deaR |
| `reference.test.ts` | `make_reference.py`, which solves the multiplier form in Python |
| `results.test.ts` | the constraints themselves: targets are feasible, weights prove the scores |
| `data.test.ts` | file formats and error messages |

All of them use the 48 DMUs in `examples`, small tables or generated data. The Python and R
scripts set three inputs of the example to 0, so that zeros are covered too. The Python script
also has a scenario with negative values.

## Open points

- AR II type weights restrictions, which link inputs and outputs, are added to the LPs like all
  other restrictions, knowing that this breaks the link to the original output/input score.
  EMS shows a warning when such restrictions are opened.

SheetJS (`xlsx`) comes from cdn.sheetjs.com, because the version on npm is outdated and has
known vulnerabilities.

## Release checklist

1. SheetJS: look for a newer version at https://cdn.sheetjs.com. If there is one, change the
   address in `package.json` and run `npm install`. `npm audit` and `npm outdated` do not
   report new versions, because the package does not come from npm.
2. Other packages: run `npm audit` and `npm outdated`. If HiGHS changes, also check
   `src/highs-components.txt`.
3. Set the version, for example with `npm version 2.0.1 --no-git-tag-version`. The About dialog
   takes it from `package.json`. If the handbook gets a new version too, change it in
   `handbook/ems-manual.tex` and everywhere the citation stands, see "How to cite".
   Say what is new in `release-notes.md`. It becomes the text of the release on GitHub and Zenodo.
4. If `handbook/ems-manual.tex` has changed, build `handbook/ems-manual.pdf` again and commit it.
5. Run `npm run check`, `npm test` and `npm run build`. Open `dist/ems.html` with a double click,
   run a model on the example and save the result as Excel, in Chrome or Edge, Firefox and Safari.
6. When everything is on `main`, choose Actions > Release > Run workflow on GitHub. The workflow
   `.github/workflows/release.yml` tests and builds EMS, creates the release with `ems.html`,
   `ems-manual.pdf` and `example.xlsx`, and puts EMS online. It creates nothing if a test fails
   or the version already has a release.
7. After a few minutes, open https://holgerscheel.github.io/ems/ and check the version in the
   About dialog. If only the job "open-ems" failed, choose "Re-run failed jobs".

Keep the names of the three files. Addresses such as
https://github.com/holgerscheel/ems/releases/latest/download/ems.html then always give the newest
files. The web page and the help in EMS link to them.

## Check that EMS is safe

- `ems.html` tells the browser to block all background connections, see
  `Content-Security-Policy` in `src/index.html`. So EMS cannot send data unnoticed.
- GitHub builds `ems.html` from this source code and signs a proof of origin. To check a
  downloaded file with the [GitHub CLI](https://cli.github.com):

```
gh attestation verify ems.html --repo holgerscheel/ems
```

## How to cite

Scheel, Holger (2026), *EMS: Efficiency Measurement System User's Manual*, Version 2.0,
https://www.holger-scheel.de/ems/, https://doi.org/10.5281/zenodo.25637810

This DOI from Zenodo stands for all versions of EMS. Zenodo also gives every release a DOI of its own.

The same citation is in `CITATION.cff`, in the help in `src/index.html` and in the handbook.

## Credits

EMS 2.0 was developed with the help of Claude (Anthropic).

## License

EMS is under the MIT license, see `LICENSE`. `ems.html` also contains HiGHS
(MIT) and SheetJS (Apache License 2.0). Their license texts have to stay with every copy, so
`build.mjs` puts them into the About dialog. When a dependency is added or HiGHS is updated,
check its license and `src/highs-components.txt`, which lists the code inside HiGHS.
