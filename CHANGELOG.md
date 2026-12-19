## [1.0.2](https://github.com/VitalyAnkh/quake-apps/compare/v1.0.1...v1.0.2) (2026-12-19)

### Bug Fixes

* **animation:** cancel owned window slides during teardown ([b28cd6d](https://github.com/VitalyAnkh/quake-apps/commit/b28cd6d7b303ada023cb3335b35fd0ca284cc2a8))
* **animation:** preserve Shell cleanup on interrupted close ([4e172c4](https://github.com/VitalyAnkh/quake-apps/commit/4e172c45be6770d698900fdb4c265ff4eb98dc9a))
* **focus:** cancel automatic hides when focus returns to the dropdown ([0b12f4e](https://github.com/VitalyAnkh/quake-apps/commit/0b12f4e56fe01afd3a2f58c4571d2a5c87e8cf92))
* **launch:** offer a one-shot escape for windowless resident apps ([70fad3b](https://github.com/VitalyAnkh/quake-apps/commit/70fad3bfac3f9f8396ff5d21591befda444e3129))
* **prefs:** apply row actions to the latest profile list ([89b8fab](https://github.com/VitalyAnkh/quake-apps/commit/89b8fab95ee746a028a4851916df8a1670d7fc80))
* **prefs:** commit typed spin values before saving a profile ([5409109](https://github.com/VitalyAnkh/quake-apps/commit/5409109b4c0145c0cee9e03afcb383908af714fd))
* **prefs:** merge concurrent edits to individual profile fields ([1eb852e](https://github.com/VitalyAnkh/quake-apps/commit/1eb852eab1f3128ce3666f640bbcc053380f2cde))
* **prefs:** preserve offline display selections across edits ([b9b4247](https://github.com/VitalyAnkh/quake-apps/commit/b9b4247c1a5669b1c52caff0b22965b5add00b54))
* **prefs:** release cancelled shortcut capture windows ([1f35d90](https://github.com/VitalyAnkh/quake-apps/commit/1f35d90bbff4e72ebacfff48c1874ccbdff494f4))
* **prefs:** render shortcut labels and app metadata as text ([47ca50d](https://github.com/VitalyAnkh/quake-apps/commit/47ca50d2a28ff5f0a779fdd10f5ddbb09fdaf412))
* release withdrawn windows without touching disposed actors ([08d5b30](https://github.com/VitalyAnkh/quake-apps/commit/08d5b30f1528d05d52d2c03b03499aabb343fa35))
* resume existing app windows before starting a session ([2edab98](https://github.com/VitalyAnkh/quake-apps/commit/2edab98b034c2c05db7bbc3dcaf491b730796507))
* **session:** hand off identities during a rapid re-enable ([d0f8296](https://github.com/VitalyAnkh/quake-apps/commit/d0f829630e5286d0f28584bb9a2a292859659193))
* **session:** preserve withdrawn client identity across re-enable ([647c520](https://github.com/VitalyAnkh/quake-apps/commit/647c520ba9c2a62f0205c80f944b8b697e02ca99))
* **shell:** release skipped effects when managed windows close ([9cd8065](https://github.com/VitalyAnkh/quake-apps/commit/9cd8065580d56d83b4dd4fd13836b18037f6c61a))
* **shortcuts:** handle rejected GSettings slot writes ([f8f4587](https://github.com/VitalyAnkh/quake-apps/commit/f8f4587664d577ea9d982fbe34076a976150fa53))
* **shortcuts:** keep typing keys available to applications ([2b43649](https://github.com/VitalyAnkh/quake-apps/commit/2b436498b41830e5204ffb682a6ce9d9c8601f18))
* **shortcuts:** namespace Shell bindings and remove only owned slots ([1620c51](https://github.com/VitalyAnkh/quake-apps/commit/1620c518ec81974ef1e511c0ff2f7530bd8ebd5a))
* show minimized windows before testing keyboard focus ([9bc7eed](https://github.com/VitalyAnkh/quake-apps/commit/9bc7eed5323c518d488b5830646153d068424c2b))

### Performance Improvements

* **prefs:** resolve each desktop entry directly by ID ([9e9d82c](https://github.com/VitalyAnkh/quake-apps/commit/9e9d82c2fa3551c01d67a5c0c3f0eb8a60054d16))
* **shell:** skip stack inspection for unmanaged windows ([23a6612](https://github.com/VitalyAnkh/quake-apps/commit/23a6612d053daf796430ab8144aeb32ac8eb4925))
* **shortcuts:** skip unchanged and empty settings mirrors ([f36fcbd](https://github.com/VitalyAnkh/quake-apps/commit/f36fcbd131763102ab2fa3edabdf2a2665ec7851))

## [1.0.1](https://github.com/VitalyAnkh/quake-apps/compare/v1.0.0...v1.0.1) (2026-12-08)

### Bug Fixes

* **launch:** show cold-started windows on the first shortcut press ([0497662](https://github.com/VitalyAnkh/quake-apps/commit/0497662a68269b0cd672f3724f40f735f486f50c))
* **prefs:** translate profile options when the editor opens ([1cad47e](https://github.com/VitalyAnkh/quake-apps/commit/1cad47e8bc1d7964d6b5f4c3ea8e56400d07eda1))

# 1.0.0 (2026-06-30)


### Bug Fixes

* **#59:** clean desktop file exec field ([#64](https://github.com/VitalyAnkh/quake-apps/issues/64)) ([6ed2caf](https://github.com/VitalyAnkh/quake-apps/commit/6ed2cafe1fbd2241877905129731807fccdfb615)), closes [#59](https://github.com/VitalyAnkh/quake-apps/issues/59)
* above window ([b6bbf39](https://github.com/VitalyAnkh/quake-apps/commit/b6bbf392c9ba180fb05147f99ccccd9c245d6517))
* check if categories are null when filtering applications ([#23](https://github.com/VitalyAnkh/quake-apps/issues/23)) ([065b09e](https://github.com/VitalyAnkh/quake-apps/commit/065b09ef173fe2422100b14543b5c706f284ac2c))
* compiled schemas missing ([5d21d6c](https://github.com/VitalyAnkh/quake-apps/commit/5d21d6cdc54de46a9f6474b31a1b689c0363c7a3))
* configure semantic-release to recognize v1.6.9 tag and use v prefix ([7138de3](https://github.com/VitalyAnkh/quake-apps/commit/7138de31ad2930fcd96f54b2a9bafcacdb44965b))
* disabling/destroying quakemode wheen unlock screen ([f47fdd0](https://github.com/VitalyAnkh/quake-apps/commit/f47fdd0b75910a906b9d02d4c6c2849c72cd5636))
* errors on kitty terminal startup timeout ([#31](https://github.com/VitalyAnkh/quake-apps/issues/31)) ([4546d4b](https://github.com/VitalyAnkh/quake-apps/commit/4546d4b75795255b0a937dac305a5be71e677e13))
* **extension:** update error message in TogglerExtension class ([2800ad8](https://github.com/VitalyAnkh/quake-apps/commit/2800ad8d5a1e1d75a14afbd9157c1edf8df42b9c))
* fit terminal to window before showing it ([#65](https://github.com/VitalyAnkh/quake-apps/issues/65)) ([18fe189](https://github.com/VitalyAnkh/quake-apps/commit/18fe189d9454f5ca94d4d778977dac7af38c5bb7))
* Ignore wl-clipboard windows to prevent focus stealing ([#58](https://github.com/VitalyAnkh/quake-apps/issues/58)) ([8888bad](https://github.com/VitalyAnkh/quake-apps/commit/8888badc1188951c2121e0f12fc159213d845f29))
* kitty terminal not triggering 'size-changed' ([#32](https://github.com/VitalyAnkh/quake-apps/issues/32)) ([#33](https://github.com/VitalyAnkh/quake-apps/issues/33)) ([bcbb6c6](https://github.com/VitalyAnkh/quake-apps/commit/bcbb6c671e56c2bd3801b864bd37bca388bc5a2b))
* **prefs:** Do not try to get an app icon and an ID for org.gnome.Terminal.desktop when it's not available ([#25](https://github.com/VitalyAnkh/quake-apps/issues/25)) ([7a914f9](https://github.com/VitalyAnkh/quake-apps/commit/7a914f91fc0d6ca488e21f4e648d4d8dc4b9a0e6))
* **prefs:** fix warning 'gint' is invalid or out of range ([b0c0aaa](https://github.com/VitalyAnkh/quake-apps/commit/b0c0aaae72e8af1bcfdabb2da2d2161a27b327a8))
* **prefs:** remove key binding restriction ([72727fe](https://github.com/VitalyAnkh/quake-apps/commit/72727fe37ab0e5f63f185aafae2e535335f134e7))
* prevent multiple quake mode instances ([9448048](https://github.com/VitalyAnkh/quake-apps/commit/94480487808011e9548f5d2526686c5137505de6))
* prevent TypeError when _handleQuakeModeTerminal returns undefined ([08d8e43](https://github.com/VitalyAnkh/quake-apps/commit/08d8e43494e9ce079ee8f264df7cfbe0610e1ffa))
* **quake-mode:** add fallback timeout for stuck CREATED_ACTOR state ([e60f64c](https://github.com/VitalyAnkh/quake-apps/commit/e60f64c6b0ffe1d831c077324680bae1ec2121cf))
* **quake-mode:** remove timeout on destroy ([b30a8b9](https://github.com/VitalyAnkh/quake-apps/commit/b30a8b976a35898c36949bb8ca92e8c5cd7cbbac))
* Reduce Vertical Size lower limit to 10 percent ([#67](https://github.com/VitalyAnkh/quake-apps/issues/67)) ([0f9de40](https://github.com/VitalyAnkh/quake-apps/commit/0f9de40beafd53b7f65bcc17061e75d7831f8992))
* small fixes and animation ([704c3aa](https://github.com/VitalyAnkh/quake-apps/commit/704c3aaaf35a9c46368d028b6e84c51d346e389e))


### Features

* **#63:** add semantic-release ([5e2ae31](https://github.com/VitalyAnkh/quake-apps/commit/5e2ae31e96f51a7e226d9ee47f0a0331765c85a7)), closes [#63](https://github.com/VitalyAnkh/quake-apps/issues/63)
* Add _terminalWindow property to QuakeMode class ([272fbf2](https://github.com/VitalyAnkh/quake-apps/commit/272fbf225b9774817dee3bd8e4016e6b1387224f)), closes [#27](https://github.com/VitalyAnkh/quake-apps/issues/27)
* add "Always On Top" option to Quake Terminal preferences ([0c745dd](https://github.com/VitalyAnkh/quake-apps/commit/0c745dda7a690bcabe701b90784862b8555009eb))
* Add "Show on the primary Display" and "Show on the current Display" preferences ([#20](https://github.com/VitalyAnkh/quake-apps/issues/20)) ([1db7a78](https://github.com/VitalyAnkh/quake-apps/commit/1db7a78fe3e15a69c1dff2b0f36d4bc1439a9741))
* add animation time configuration setting ([3aff941](https://github.com/VitalyAnkh/quake-apps/commit/3aff941eee192944aab2206a834a68ca0c7dd7c0))
* add better default ([ba26c77](https://github.com/VitalyAnkh/quake-apps/commit/ba26c770de8727cbbde443380ab83eafc3d1aa8e))
* Add custom terminal arguments per application ([94c36f5](https://github.com/VitalyAnkh/quake-apps/commit/94c36f56e1cf3370e33dc7b41a70a8348b6998f9)), closes [#30](https://github.com/VitalyAnkh/quake-apps/issues/30) [#44](https://github.com/VitalyAnkh/quake-apps/issues/44) [#45](https://github.com/VitalyAnkh/quake-apps/issues/45)
* add defense code ([6defc09](https://github.com/VitalyAnkh/quake-apps/commit/6defc0904f050454ebf9515231abaa0ee11fa70f))
* add handling for Quake Mode terminal ([6db4fb5](https://github.com/VitalyAnkh/quake-apps/commit/6db4fb50d157c39424eb0f478ada7eecdceedd4d))
* add Makefile for extension management ([bfec285](https://github.com/VitalyAnkh/quake-apps/commit/bfec2856d4adbe168defc246f9c818ce8ed83355))
* add new keyval options to keyvalIsAllowed function ([b302fba](https://github.com/VitalyAnkh/quake-apps/commit/b302fbacaee43a97c69a9d566a64ab938315e760))
* add new methods and properties to QuakeMode class ([fdf5a3d](https://github.com/VitalyAnkh/quake-apps/commit/fdf5a3d6035e230b88aa23c267a6a74b5e4a2e4d))
* add null check for terminalWindow in QuakeMode class ([44c8138](https://github.com/VitalyAnkh/quake-apps/commit/44c8138425ea4d09196ca5516148c88e83e6603f))
* add signal connection management ([6823fa0](https://github.com/VitalyAnkh/quake-apps/commit/6823fa091ab35f2aae187b9d40eeb3214ed0d0fc))
* add SignalConnector class and on/once functions ([bdb05a6](https://github.com/VitalyAnkh/quake-apps/commit/bdb05a6db649d1ba43291eb4d0e29189c2a341fa))
* add support for GNOME 50 ([#78](https://github.com/VitalyAnkh/quake-apps/issues/78)) ([e1285a2](https://github.com/VitalyAnkh/quake-apps/commit/e1285a2b99c9046ccd7bea99563eac4666fb8c18))
* add support for multi-screen ([0fe16be](https://github.com/VitalyAnkh/quake-apps/commit/0fe16bebf86ef50f023966c9476a10ea1352f785)), closes [#5](https://github.com/VitalyAnkh/quake-apps/issues/5)
* add support for relative position display choices ([#83](https://github.com/VitalyAnkh/quake-apps/issues/83)) ([b82ba80](https://github.com/VitalyAnkh/quake-apps/commit/b82ba80b2f7091c376521079126659951bf44d67))
* add taskbar configuration check in QuakeMode ([2328704](https://github.com/VitalyAnkh/quake-apps/commit/232870408f932029812642c7db6f4ff75d3d99db)), closes [#40](https://github.com/VitalyAnkh/quake-apps/issues/40)
* add vertical-size setting to Quake Terminal extension ([01d4c2b](https://github.com/VitalyAnkh/quake-apps/commit/01d4c2b9ac9d9ac66afa0321b31d5eddcf6d2253))
* allow specific single keyval values ([6ff0b1f](https://github.com/VitalyAnkh/quake-apps/commit/6ff0b1f3aad5435f5893e84e383d04b943b94aa0)), closes [#6](https://github.com/VitalyAnkh/quake-apps/issues/6)
* animate terminal appearance with opacity ([2eeccd9](https://github.com/VitalyAnkh/quake-apps/commit/2eeccd918f429533947ae600eefabc97781e68c1))
* display monitor description instead of model in ([8bc14e4](https://github.com/VitalyAnkh/quake-apps/commit/8bc14e44766fb32c33bc9b4e5e86758b6e2e693e))
* enhance close animation behavior when exiting ([8d7b404](https://github.com/VitalyAnkh/quake-apps/commit/8d7b404998644e7651d5ab7f597eaebd92b44df3))
* enhance README with new features and installation guide ([ae4f46b](https://github.com/VitalyAnkh/quake-apps/commit/ae4f46b0399752bca0a3e42b2c4a4b8a7299b5bb))
* fine tuning terminal position and add auto hide option ([6d58fc2](https://github.com/VitalyAnkh/quake-apps/commit/6d58fc2ffd3323c50ce29d4c57925b9362ebb250)), closes [#7](https://github.com/VitalyAnkh/quake-apps/issues/7) [#8](https://github.com/VitalyAnkh/quake-apps/issues/8)
* **GNOME46:** add support ([d5d3598](https://github.com/VitalyAnkh/quake-apps/commit/d5d3598a13581ebfa95e41f1e969e179d47fcdf1))
* improve feedback ([3890d04](https://github.com/VitalyAnkh/quake-apps/commit/3890d04d2cd66aae995bd13ddaf76e2f1c0c12ed))
* **metadata:** update description ([a7a5ad4](https://github.com/VitalyAnkh/quake-apps/commit/a7a5ad44468ba40db665a3fd9ca376ac4d81d404))
* **prefs:** Add option to hide terminal in specific modes ([5d957e3](https://github.com/VitalyAnkh/quake-apps/commit/5d957e33b037edd8c63286d3976af6532f5a9fc3))
* **prefs:** improve shortcut assign session ([1e57fbd](https://github.com/VitalyAnkh/quake-apps/commit/1e57fbd495b5311991668f30ccc416bcf7b79c5a))
* refactor quake mode for improved lifecycle management ([09be09f](https://github.com/VitalyAnkh/quake-apps/commit/09be09f45aeb618f235ee31e797af0110a8c532e))
* Refactor QuakeMode for improved window management ([311e8e4](https://github.com/VitalyAnkh/quake-apps/commit/311e8e4202d14381dafb9088d21ea8913e13d704)), closes [#42](https://github.com/VitalyAnkh/quake-apps/issues/42)
* release version 1.6.9 ([2f2d4e3](https://github.com/VitalyAnkh/quake-apps/commit/2f2d4e35b3d6c6f1f1e3694e246f50f20fb24e9b))
* safe guard and better logging ([a7e12e4](https://github.com/VitalyAnkh/quake-apps/commit/a7e12e494d61c63c1d6d7cef337d1adadfc422f7))
* update link to Quake Terminal extension ([11f4e68](https://github.com/VitalyAnkh/quake-apps/commit/11f4e684db11c35a66ca85b566919b1b64fd7ee8))
* update metadata.json for Quake Terminal extension ([f11da57](https://github.com/VitalyAnkh/quake-apps/commit/f11da5743c32107d43d95e2bfa3d9175741207a3))
* update Quake Mode implementation ([75bcd81](https://github.com/VitalyAnkh/quake-apps/commit/75bcd81c9fae54b466295aa87d9cb4eb70ef5694))
* update Quake Terminal extension ([4dff3bd](https://github.com/VitalyAnkh/quake-apps/commit/4dff3bd802a30d2780665a3c573ed00b717658b5))
* update Quake Terminal preferences ([#22](https://github.com/VitalyAnkh/quake-apps/issues/22)) ([9a93195](https://github.com/VitalyAnkh/quake-apps/commit/9a93195cca75475dbfe92da99b90ccc7ee6407f1))


### Performance Improvements

* use injected Meta.Display ([9bc8c97](https://github.com/VitalyAnkh/quake-apps/commit/9bc8c970fc73d177bd066a2b47dc7c27540ff178))

# Changelog

## 1.0.0

- Rename the extension to Quake Apps with a new UUID, schema namespace, package slug, and repository identity.
- Keep the profile-driven Quake-style hotkey model for arbitrary desktop applications.
- Remove legacy single-app settings from the new schema; existing old-extension settings are intentionally not migrated.
