## ADDED Requirements

### Requirement: Reload button in the installed app

When the page runs in standalone display mode, meaning `matchMedia("(display-mode: standalone)")` matches or `navigator.standalone` is `true` (iOS home-screen app), the header SHALL show a `↻` button with the accessible name `重新載入` beside the connection status, and pressing it SHALL reload the page. Otherwise the button SHALL NOT be shown. The decision SHALL be made once when the page loads.

#### Scenario: Installed app

- **WHEN** the dashboard is opened from the home screen and `matchMedia("(display-mode: standalone)")` matches
- **THEN** the header shows the `↻` button, and pressing it reloads the page

#### Scenario: Browser tab

- **WHEN** the dashboard is opened in a browser tab where the display mode is `browser` and `navigator.standalone` is not `true`
- **THEN** the header shows no reload button

##### Example: standalone detection

| display-mode standalone matches | navigator.standalone | Button shown |
| --- | --- | --- |
| true | (absent) | yes |
| false | true | yes |
| false | false | no |
| false | (absent) | no |
| (matchMedia unavailable) | (absent) | no |
