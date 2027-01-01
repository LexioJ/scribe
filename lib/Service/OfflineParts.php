<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

/** The scripts and styles Scribe needs without a connection, also those that are only loaded when somebody opens a dialog */
class OfflineParts {
    /** Settings and calls need a connection anyway. The better recognition has 376 MB and a program of its own. */
    private const ELSEWHERE = '/^(?:scribe-)?(?:adminSettings|personalSettings|talk|TalkApp|mountTalk|KeptNotes|usePostNotes|better|transformers-4|trialSound|offline)\b|jspi/';
    /** Only if the model is in the browser already */
    private const WHISPER = '/^(?:scribe-transcription|transformers-|ort-wasm)/';

    public function __construct(private string $root = __DIR__ . '/../../') {}

    /** @return array{all: list<string>, whisper: list<string>} from the folder of the app: "js/scribe-main.mjs" */
    public function list(): array {
        $found = ['all' => [], 'whisper' => []];
        foreach (['js' => '/\.(?:m?js|wasm)$/', 'css' => '/\.css$/'] as $folder => $kind) {
            foreach (@scandir($this->root . $folder) ?: [] as $name) {
                if (preg_match($kind, $name) === 1 && preg_match(self::ELSEWHERE, $name) !== 1) {
                    $found[preg_match(self::WHISPER, $name) === 1 ? 'whisper' : 'all'][] = "$folder/$name";
                }
            }
        }
        return $found;
    }
}
