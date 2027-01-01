<?php
declare(strict_types=1);
namespace OCA\Scribe\Controller;

use OCA\Scribe\AppInfo\Application;
use OCA\Scribe\Service\AppIcon;
use OCA\Scribe\Service\SpeechService;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\Attribute\PublicPage;
use OCP\AppFramework\Http\DataDisplayResponse;
use OCP\AppFramework\Http\JSONResponse;
use OCP\AppFramework\Http\Response;
use OCP\Defaults;
use OCP\IConfig;
use OCP\IL10N;
use OCP\IRequest;

/** What the browser needs to open Scribe in a window of its own, like a program */
class WindowController extends Controller {
    /** The page knows its own window by this. It must never change: for browsers, the start address is the name of the installed app. */
    private const START = './?window=own';
    private const ICON_SECONDS = 7 * 24 * 3600;

    public function __construct(
        IRequest $request,
        private AppIcon $icon,
        private Defaults $defaults,
        private IConfig $config,
        private IL10N $l,
        private SpeechService $speech,
    ) {
        parent::__construct(Application::APP_ID, $request);
    }

    /**
     * Takes the place of the one Nextcloud has for every app, see src/utils/ownWindow.js: that one has no shortcuts and names the
     * platform as well. All addresses go from this one, "…/apps/scribe/manifest". So they are right in a subfolder and with
     * "/index.php" too, and the window belongs to the very address that is open.
     */
    #[NoAdminRequired]
    #[NoCSRFRequired]
    public function manifest(): JSONResponse {
        // Administrators can forbid windows for all apps. Then there is none for Scribe either.
        $isAllowed = $this->config->getSystemValueBool('theming.standalone_window.enabled', true);
        $icons = [];
        foreach ([AppIcon::ANY, AppIcon::MASKABLE] as $kind) {
            foreach (AppIcon::SIZES as $size) {
                $icons[] = ['src' => "icon/$kind/$size?v=" . $this->icon->version(), 'type' => 'image/png', 'sizes' => "{$size}x$size", 'purpose' => $kind];
            }
        }
        $response = new JSONResponse([
            'name' => 'Scribe',
            'short_name' => 'Scribe',
            'lang' => str_replace('_', '-', $this->l->getLanguageCode()),
            'start_url' => self::START,
            'scope' => './',
            'display' => $isAllowed ? 'standalone' : 'browser',
            'theme_color' => $this->defaults->getColorPrimary(),
            'background_color' => '#ffffff',
            'icons' => $icons,
            // They only choose what it shall be. Nothing is recorded before somebody presses the button on the start page.
            'shortcuts' => [
                ['name' => $this->l->t('New meeting'), 'url' => self::START . '#start=meeting'],
                ['name' => $this->l->t('New dictation'), 'url' => self::START . '#start=dictation'],
            ],
            // "Open with" in the files of the computer. It opens the dialog for importing, and nothing is sent before somebody presses the button there.
            'file_handlers' => [['action' => self::START, 'accept' => $this->fileKinds(), 'launch_type' => 'single-client']],
            // A window that records must never be loaded anew for a shortcut
            'launch_handler' => ['client_mode' => ['focus-existing', 'auto']],
        ]);
        $response->addHeader('Content-Type', 'application/manifest+json; charset=utf-8');
        return $response;
    }

    /** @return array<string, list<string>> what can be imported: sound only if a service writes the text */
    private function fileKinds(): array {
        $texts = ['text/vtt' => ['.vtt'], 'application/x-subrip' => ['.srt']];
        return $this->speech->isReady() ? ['audio/*' => ['.mp3', '.m4a', '.wav', '.ogg', '.opus', '.flac', '.webm'], ...$texts] : $texts;
    }

    /** Nothing but the logo in the color of the page for signing in */
    #[PublicPage]
    #[NoCSRFRequired]
    public function icon(string $kind, int $size): Response {
        $image = $this->icon->draw($kind, $size);
        if ($image === null) {
            return new JSONResponse([], Http::STATUS_NOT_FOUND);
        }
        $response = new DataDisplayResponse($image, Http::STATUS_OK, ['Content-Type' => 'image/png']);
        $response->cacheFor(self::ICON_SECONDS, true);
        return $response;
    }
}
