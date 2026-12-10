## MODIFIED Requirements

### Requirement: Screen font size control

The session panel SHALL offer three buttons for the screen's font size: `A−`, `A+` and `自動`. In automatic mode, the default, the font size SHALL be the size that fits the terminal's `cols` into the panel width, kept between 6 and 20 px. `A−` and `A+` SHALL switch to a fixed size one pixel smaller or larger than the shown size rounded to a whole pixel, kept between 6 and 24 px; at a fixed size the screen SHALL scroll sideways when it is wider than the panel. `自動` SHALL return to automatic mode. The page SHALL store the choice in `localStorage` under the key `csr.screenFont` as `"auto"` or a whole number from 6 to 24, SHALL restore it when the page loads, and SHALL fall back to automatic mode for a missing or invalid stored value. Failure to read or write `localStorage` SHALL NOT break the page.

#### Scenario: Automatic size follows the panel width

- **WHEN** automatic mode shows a terminal of a given `cols` in a panel of a given content width
- **THEN** the font size is the width divided by `cols × 0.6`, kept between 6 and 20 px

##### Example: automatic sizes

| Panel content width (px) | cols | Font size (px) | Notes |
| --- | --- | --- | --- |
| 576 | 80 | 12 | fits exactly at 12 |
| 768 | 80 | 16 | wider than 12 px allows; grows |
| 1200 | 80 | 20 | capped at 20 |
| 400 | 100 | 6.67 | shrinks to fit |
| 300 | 200 | 6 | never below 6; the screen scrolls sideways |

#### Scenario: Larger from automatic

- **WHEN** automatic mode shows the screen at 8.4 px and the owner presses `A+`
- **THEN** the screen uses a fixed 9 px and `csr.screenFont` is `9`

##### Example: font size steps

| Shown size | Button | Result |
| --- | --- | --- |
| 8.4 (auto) | A+ | 9 |
| 8.4 (auto) | A− | 7 |
| 6 (fixed) | A− | 6 |
| 24 (fixed) | A+ | 24 |
| 14 (fixed) | 自動 | auto |

#### Scenario: Stored choice restored

- **WHEN** `csr.screenFont` holds `14` and the page loads
- **THEN** the screen uses a fixed 14 px

#### Scenario: Invalid stored value

- **WHEN** `csr.screenFont` holds `"huge"`, `5` or `25`
- **THEN** the screen uses automatic mode
