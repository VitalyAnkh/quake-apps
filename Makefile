NAME=quake-apps
DOMAIN=vitalyankh.github.io
EXTENSION_ID=$(NAME)@$(DOMAIN)
PACKED_EXTENSION_FILE=$(EXTENSION_ID).shell-extension.zip

.PHONY: compile pack uninstall install

compile:
	@glib-compile-schemas src/schemas
	@echo "Compiled schemas"

pack: compile
	@echo "Packing $(NAME) extension ..."
	@if [ -f "$(PACKED_EXTENSION_FILE)" ]; then \
	rm -v "$(PACKED_EXTENSION_FILE)"; \
	fi
	@gnome-extensions pack --podir=po \
		--extra-source='client-registry.js' \
		--extra-source='quake-mode.js' \
		--extra-source='extension-runtime-guards.js' \
		--extra-source='pending-profile-actions.js' \
		--extra-source='profile-store.js' \
		--extra-source='profile-binding-controller.js' \
		--extra-source='profile-validation.js' \
		--extra-source='prefs-profile-validation.js' \
		--extra-source='prefs-profile-dialog.js' \
		--extra-source='profile-diff.js' \
		--extra-source='launch-command.js' \
		--extra-source='window-state-restorer.js' \
		--extra-source='window-selection.js' \
		--extra-source='shell-patch-coordinator.js' \
		src
	@FILE_SIZE_KB=$$($$(which stat) -c%s "$(PACKED_EXTENSION_FILE)" | awk '{printf "%.2f KB", $$1/1024}'); echo "Packed $(NAME): $$FILE_SIZE_KB"

uninstall:
	@echo "Uninstalling $(NAME) extension..."
	@if [ -d "$$HOME/.local/share/gnome-shell/extensions/$(EXTENSION_ID)" ]; then \
	echo "Extension $(EXTENSION_ID) found. Proceeding with uninstallation..."; \
	gnome-extensions uninstall "$(EXTENSION_ID)"; \
	rm -rf "$$HOME/.local/share/gnome-shell/extensions/$(EXTENSION_ID)"; \
	echo "Done uninstalling."; \
	else \
	echo "Extension $(EXTENSION_ID) not installed. Nothing to do."; \
	fi

install: compile pack uninstall
	@echo "Installing $(NAME) extension ..."
	@gnome-extensions install "$(PACKED_EXTENSION_FILE)"
	@echo "Done installing. To see it in action restart your session."
