<?php
declare(strict_types=1);
namespace OCA\Scribe\Middleware;

use OCA\Scribe\Controller\PageController;
use OCP\AppFramework\Middleware;
use OCP\IRequest;

/**
 * Nextcloud puts a manifest of its own into every page, see src/utils/ownWindow.js. If a script takes its place later, the browser
 * may have the first one already, and offers to install another app. So there is only ours, from the beginning.
 */
class ManifestMiddleware extends Middleware {
    private const LINK = '/(<link\b[^>]*\brel="manifest"[^>]*\bhref=")[^"]*(")/';

    public function __construct(private IRequest $request) {}

    public function beforeOutput($controller, $methodName, $output) {
        if (!$controller instanceof PageController || $methodName !== 'index' || !is_string($output)) {
            return $output;
        }
        // Beside the page, as the browser sees its address: behind a proxy the server does not know it
        $path = strtok($this->request->getRequestUri(), '?#');
        $address = is_string($path) && str_ends_with($path, '/') ? 'manifest' : 'scribe/manifest';
        // If Nextcloud writes it in another way some day, the script still does it
        return preg_replace(self::LINK, '${1}' . $address . '${2}', $output, 1) ?? $output;
    }
}
