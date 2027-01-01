# Makefile for the Scribe Nextcloud app

app_name=scribe
project_dir=$(CURDIR)
build_dir=$(project_dir)/build
sign_dir=$(build_dir)/sign
cert_dir=$(HOME)/.nextcloud/certificates
version=$(shell sed -n 's:.*<version>\(.*\)</version>.*:\1:p' appinfo/info.xml)
package=$(build_dir)/$(app_name)-$(version).tar.gz

all: dev

# Rebuild on every change
.PHONY: dev
dev:
	npm run watch

.PHONY: build
build:
	# The build empties js/, but not css/
	rm -rf css
	npm run build

.PHONY: npm
npm:
	npm ci

.PHONY: test
test:
	npm test
	@for file in tests/php/*.php; do php $$file || exit 1; done

.PHONY: clean
clean:
	rm -rf $(sign_dir) $(package)

# Only what the app needs on a server
.PHONY: appstore
appstore: clean test build
	mkdir -p $(sign_dir)/$(app_name)
	cp -R appinfo css img js l10n lib resources templates CHANGELOG.md LICENSE LICENSES README.md $(sign_dir)/$(app_name)/
	find $(sign_dir) -name '*.map' -delete
	find $(sign_dir) -name '*.map.license' -delete
	find $(sign_dir) -name '.DS_Store' -delete
	# Without what macOS adds, otherwise Linux prints a warning for every file
	COPYFILE_DISABLE=1 tar --no-xattrs -czf $(package) -C $(sign_dir) $(app_name)
	@echo "Created $(package)"
	@if [ -f $(cert_dir)/$(app_name).key ]; then \
		echo "Signature for the app store:"; \
		openssl dgst -sha512 -sign $(cert_dir)/$(app_name).key $(package) | openssl base64; \
	fi

.PHONY: help
help:
	@echo "Available targets:"
	@echo "  make npm        - Install Node.js dependencies"
	@echo "  make dev        - Rebuild on every change"
	@echo "  make build      - Build for production"
	@echo "  make test       - Run JavaScript and PHP tests"
	@echo "  make appstore   - Package the app for the app store"
	@echo "  make clean      - Remove the packages"
