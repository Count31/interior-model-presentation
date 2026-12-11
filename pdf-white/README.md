# Embedded PDF / white-model implementation

The included `templates/`, `LICENSE`, and the following files in `scripts/` were copied from the installed MIT-licensed `cad-to-3d-white-model` skill: `extract_pdf_vectors.py`, `grid.mjs`, `furn.mjs`, `validate_white.mjs`, `overlay_check.py`, `capture.mjs`, `serve.mjs`. The embedded copy runs without mounting that skill. The original implementation and license are retained; DXF/DWG tools and prior project data are not included.

This skill adds `prepare_pdf.py` (content-aware cache and named layer check), `build_white.mjs` (reviewed layer mapping and calibrated data), and `stage_white.mjs` (local viewer and assets). Start at [PDF handoff](../docs/pdf-handoff.md). `white.json` is this viewer's input; it is not the presentation GLB metadata format.

The upstream material remains available under its [MIT license](LICENSE). The [skill distribution terms](../LICENSE) apply to the maintainer's own additions and original changes, including the author notice, to the extent the maintainer may license them.
