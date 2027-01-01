<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

use OCP\AppFramework\Http\FileDisplayResponse;
use OCP\Files\IAppData;
use OCP\Files\NotFoundException;
use OCP\Files\NotPermittedException;
use OCP\Files\SimpleFS\ISimpleFolder;
use OCP\IConfig;
use OCP\ITempManager;
use Psr\Log\LoggerInterface;
use InvalidArgumentException;
use RuntimeException;

/**
 * Service for managing local Transformers.js models
 *
 * Handles downloading, storing, and serving Transformers.js model files
 * to avoid timeout issues when loading models directly from HuggingFace.
 */
class ModelService {
	/** The model that runs in the browser */
	public const WHISPER = 'Xenova/whisper-base';
	/** More accurate, for strong computers, and only as long as an administrator has loaded it. Must match utils/browserModels.js. */
	public const BETTER = 'onnx-community/cohere-transcribe-2.0-nano-ONNX';

	/**
	 * Lists exactly the files Transformers.js requests. One fixed version: browsers run what is in these files, so nobody may
	 * exchange them later.
	 */
	protected const MODELS = [
		self::WHISPER => [
			'revision' => '64da57285918e20ea79ea5c88eed7197933abaa8',
			'files' => [
				'onnx/decoder_model_merged_quantized.onnx' => ['bytes' => 53707539, 'sha256' => 'a6beb6baabb66f00b6a686d828c95ffca6146d51900cbad0266cad38f64cf861'],
				'onnx/encoder_model_quantized.onnx' => ['bytes' => 23200850, 'sha256' => '3e345e977b55620a37c0c2b2af0644e019afdfad562dcf71eb929bb7274285f9'],
				'tokenizer.json' => ['bytes' => 2480466, 'sha256' => '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566'],
				'config.json' => ['bytes' => 2248, 'sha256' => 'd1d347fdb422e6347c2f843a90d375aa67ea3f4b3e20d2c3075f9a9f6243685b'],
				'tokenizer_config.json' => ['bytes' => 282683, 'sha256' => '2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce'],
				'generation_config.json' => ['bytes' => 3776, 'sha256' => '3bba359e33fdd6dc1c10f71846a477d339b0242f462f70ea1dd73274caa38d05'],
				'preprocessor_config.json' => ['bytes' => 339, 'sha256' => 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d'],
			],
		],
		// Cohere Transcribe 2.0 Nano, Apache License 2.0
		self::BETTER => [
			'revision' => '772ddbc4c50b683b944afd58dc48e1bbc9040797',
			'files' => [
				'config.json' => ['bytes' => 2312, 'sha256' => '4d9f603b73edac55973388bf1bbca680b5d1b9f10a600c894cfb928afef840d6'],
				'generation_config.json' => ['bytes' => 250, 'sha256' => '66f1c7bee7c16a0ec29b660a9c178693aa3aebc527b5b49491eae5485f947bf4'],
				'preprocessor_config.json' => ['bytes' => 393, 'sha256' => 'e4ba22a863a955dedbb99f1aa6ef3e662b38ba9392c331f3827eb9921ab0a2f1'],
				'processor_config.json' => ['bytes' => 1187, 'sha256' => 'c6b8badb39b4621af0348edf9c2fca088ff178d8b6e664933c5023ced493b773'],
				'chat_template.jinja' => ['bytes' => 1921, 'sha256' => '54a355aeca36937a3152140f93316847497717c68bdcbd534ec0db154812746c'],
				'tokenizer.json' => ['bytes' => 1816684, 'sha256' => 'e1d0e811976d86979b8d4320d26b52c626b45588b1d9bb39846613bdb054fee5'],
				'tokenizer_config.json' => ['bytes' => 4238, 'sha256' => '9acb489676f6933e83f121cb0974d1f055b283dca5b7bf7c99cc647c7942abc3'],
				'special_tokens_map.json' => ['bytes' => 4086, 'sha256' => 'd385b32b139031cd70ae6d5010b6ad47803e4e5e672418a8e2a10353eddb09bf'],
				'alignment_tokenizer/tokenizer.json' => ['bytes' => 1640211, 'sha256' => '408e25243b93fe1e1bf62eb77bc2dece0e969f2a9175d95b0b0ba98aaea40801'],
				'alignment_tokenizer/tokenizer_config.json' => ['bytes' => 269, 'sha256' => '0c661b8af99274bf302673793b8e85ae90050d330a8be42cf121f61c64c75f68'],
				'onnx/encoder_model_q4f16.onnx' => ['bytes' => 1393159, 'sha256' => '2ba39f89770b172014a910b8e4f13fc628ed9f054121652abb12ef208b48c798'],
				'onnx/encoder_model_q4f16.onnx_data' => ['bytes' => 290239210, 'sha256' => '1b842e5a9edefae5767f213df14843905eb82339597979017364449dfe1120a9'],
				'onnx/decoder_model_merged_q4f16.onnx' => ['bytes' => 306852, 'sha256' => 'c11232d0faf9643a03a08d9626ca32458f9ffea1553b5df05d946b89d356e4ad'],
				'onnx/decoder_model_merged_q4f16.onnx_data' => ['bytes' => 80740352, 'sha256' => '474b1beb46251fb40f73445571130406609401a7573e04d6bbffb96778e30040'],
			],
		],
	];

	private const HUGGINGFACE_BASE_URL = 'https://huggingface.co';
	private const MODELS_FOLDER = 'models';
	private const DOWNLOAD_TIMEOUT = 3600; // seconds for one file, all tries together
	private const CONNECT_TIMEOUT = 30;
	/** A connection that brings next to nothing for so long is broken */
	private const STALLED_AFTER = 60;
	private const MIN_BYTES_PER_SECOND = 1000;
	/** … in a row that bring next to nothing. Some servers break off every connection after a while, and the file arrives all the same. */
	private const TRIES = 5;
	private const PROGRESS = 100_000;
	/** What has to stay free on the disk */
	private const RESERVE = 200_000_000;
	/** … and in a temporary folder on a disk of its own, which is often small */
	private const RESERVE_TEMPORARY = 20_000_000;
	private const PIECE = 1_048_576;

	public function __construct(
		private IAppData $appData,
		private LoggerInterface $logger,
		private ITempManager $temp,
		private IConfig $config,
	) {}

	/**
	 * Get the download status of a specific model
	 *
	 * @param string $modelId The model identifier (e.g., 'Xenova/whisper-base')
	 * @return array Status information with keys: status, files_present, files_total
	 *               Status can be: 'available', 'loading', 'partial', 'not_downloaded', 'error'
	 * @throws InvalidArgumentException If model ID is not in manifest
	 */
	public function getModelStatus(string $modelId): array {
		$status = $this->lookAtFiles($modelId);
		return in_array($status['status'], ['partial', 'not_downloaded'], true) && $this->isLoading($modelId) ? ['status' => 'loading'] + $status : $status;
	}

	private function lookAtFiles(string $modelId): array {
		if (!isset(static::MODELS[$modelId])) {
			$this->logger->warning('[Scribe] Invalid model ID requested', ['modelId' => $modelId]);
			throw new InvalidArgumentException("Invalid model ID: {$modelId}");
		}

		try {
			$modelsFolder = $this->getModelsFolder();
			$folderName = $this->modelIdToFolderName($modelId);

			try {
				$folder = $modelsFolder->getFolder($folderName);
			} catch (NotFoundException $e) {
				return [
					'status' => 'not_downloaded',
					'files_present' => 0,
					'files_total' => count(static::MODELS[$modelId]['files']),
				];
			}

			$requiredFiles = array_keys(static::MODELS[$modelId]['files']);
			$presentFiles = [];

			foreach ($requiredFiles as $file) {
				try {
					// Handle subdirectories in filename (e.g., 'onnx/model.onnx')
					if (strpos($file, '/') !== false) {
						$dirPath = dirname($file);
						$fileName = basename($file);
						$subfolder = $folder->getFolder($dirPath);
						$fileNode = $subfolder->getFile($fileName);
					} else {
						$fileNode = $folder->getFile($file);
					}
					// Whatever broke off in the middle is not there
					if ((int)$fileNode->getSize() === static::MODELS[$modelId]['files'][$file]['bytes']) {
						$presentFiles[] = $file;
					}
				} catch (NotFoundException $e) {
					// File doesn't exist
				}
			}

			if (count($presentFiles) === count($requiredFiles)) {
				return [
					'status' => 'available',
					'files_present' => count($presentFiles),
					'files_total' => count($requiredFiles),
				];
			}

			if (count($presentFiles) > 0) {
				$this->logger->info('[Scribe] Model partially downloaded', [
					'modelId' => $modelId,
					'present' => count($presentFiles),
					'missing' => count($requiredFiles) - count($presentFiles),
				]);
				return [
					'status' => 'partial',
					'files_present' => count($presentFiles),
					'files_total' => count($requiredFiles),
				];
			}

			return [
				'status' => 'not_downloaded',
				'files_present' => 0,
				'files_total' => count($requiredFiles),
			];
		} catch (NotPermittedException $e) {
			$this->logger->error('[Scribe] Permission denied checking model status', [
				'modelId' => $modelId,
				'exception' => $e->getMessage(),
			]);
			return [
				'status' => 'error',
				'error' => $e->getMessage(),
				'files_present' => 0,
				'files_total' => count(static::MODELS[$modelId]['files']),
			];
		} catch (\Exception $e) {
			$this->logger->error('[Scribe] Error checking model status', [
				'modelId' => $modelId,
				'exception' => $e->getMessage(),
			]);
			return [
				'status' => 'error',
				'error' => $e->getMessage(),
				'files_present' => 0,
				'files_total' => count(static::MODELS[$modelId]['files']),
			];
		}
	}

	/**
	 * Load a model from Hugging Face. A file is written to the disk piece by piece and never held in memory: the largest are bigger
	 * than what PHP may use. It only gets to its place once it is the expected one, and files that are there already stay.
	 *
	 * @param callable|null $progress gets ['status' => 'downloading', 'file' => name, 'progress' => 0 to 100]
	 * @throws InvalidArgumentException if nobody knows this model
	 * @throws RuntimeException if a file could not be loaded
	 */
	public function downloadModel(string $modelId, ?callable $progress = null): void {
		if (!isset(static::MODELS[$modelId])) {
			throw new InvalidArgumentException(sprintf('Invalid model ID "%s"', $modelId));
		}
		['files' => $files, 'revision' => $revision] = static::MODELS[$modelId];
		// Web servers often break off after a minute. What has begun goes on, and the page asks for the status.
		ignore_user_abort(true);

		$lock = $this->lock($modelId);
		try {
			$folder = $this->subfolder($this->getModelsFolder(), $this->modelIdToFolderName($modelId));
			$missing = array_filter($files, fn (array $expected, string $name): bool => !$this->isThere($folder, $name, $expected), ARRAY_FILTER_USE_BOTH);
			$this->checkSpace($missing);

			$total = array_sum(array_column($files, 'bytes'));
			$done = $total - array_sum(array_column($missing, 'bytes'));
			foreach ($missing as $name => $expected) {
				$tell = $progress === null ? null : fn (int $bytes) => $progress(['status' => 'downloading', 'file' => $name, 'progress' => ($done + $bytes) / $total * 100]);
				$path = $this->begunPath($expected);
				$this->loadFile($this->buildUrl($modelId, $revision, $name), $path, $expected, $tell);
				try {
					$this->store($folder, $name, $path, $expected);
				} finally {
					@unlink($path);
				}
				$done += $expected['bytes'];
				$this->logger->info('[Scribe] Downloaded model file', ['modelId' => $modelId, 'file' => $name, 'size' => $expected['bytes']]);
			}
			if ($progress !== null) {
				$progress(['status' => 'downloading', 'file' => 'complete', 'progress' => 100]);
			}
		} catch (NotPermittedException $e) {
			$this->logger->error('[Scribe] Permission denied during download', ['modelId' => $modelId, 'exception' => $e->getMessage()]);
			throw new RuntimeException('Permission denied accessing model storage', 0, $e);
		} catch (RuntimeException $e) {
			$this->logger->error('[Scribe] Download failed', ['modelId' => $modelId, 'exception' => $e->getMessage()]);
			throw $e;
		} finally {
			@unlink($this->lockPath($modelId));
			fclose($lock);
		}
	}

	/** The name is a secret, because others may write into the temporary folder as well */
	private function lockPath(string $modelId): string {
		return $this->secretPath('scribe-model-', $modelId);
	}

	/** What has come of a file waits here for the next load. By its beginning, Nextcloud knows it as its own and removes it after an hour. */
	private function begunPath(array $expected): string {
		return $this->secretPath('oc_tmp_scribe', $expected['sha256']);
	}

	private function secretPath(string $begin, string $what): string {
		return rtrim($this->temp->getTempBaseDir(), '/') . '/' . $begin . substr(hash_hmac('sha256', $what, $this->config->getSystemValueString('secret')), 0, 32);
	}

	/**
	 * Only one load of a model at a time. The system gives this lock back by itself, whatever ends the process. Other web servers of
	 * the same Nextcloud do not see it, so store() looks as well.
	 *
	 * @return resource
	 * @throws ModelProblem if somebody else is loading it
	 */
	private function lock(string $modelId) {
		$path = $this->lockPath($modelId);
		// isLoading() holds it for a moment, and whoever has just finished takes the file away
		for ($try = 0; $try < 5; $try++) {
			$lock = @fopen($path, 'cb');
			if ($lock === false) {
				throw new RuntimeException('The folder for temporary files cannot be written');
			}
			clearstatcache(true, $path);
			if (flock($lock, LOCK_EX | LOCK_NB) && (@stat($path)['ino'] ?? null) === fstat($lock)['ino']) {
				return $lock;
			}
			fclose($lock);
			usleep(50_000);
		}
		throw new ModelProblem('loading', 'This model is being loaded already');
	}

	private function isLoading(string $modelId): bool {
		$lock = @fopen($this->lockPath($modelId), 'rb');
		if ($lock === false) {
			return false;
		}
		$isFree = flock($lock, LOCK_SH | LOCK_NB);
		fclose($lock);
		return !$isFree;
	}

	/**
	 * Browsers that have it already keep it, but no other one gets it any more, and none may begin with it: see findModel().
	 *
	 * @throws InvalidArgumentException if it is none that may go
	 * @throws ModelProblem if it is being loaded
	 */
	public function removeModel(string $modelId): void {
		if ($modelId !== self::BETTER) {
			throw new InvalidArgumentException('This model cannot be removed');
		}
		$lock = $this->lock($modelId);
		try {
			$this->getModelsFolder()->getFolder($this->modelIdToFolderName($modelId))->delete();
		} catch (NotFoundException) {
			// Gone already
		} finally {
			@unlink($this->lockPath($modelId));
			fclose($lock);
		}
	}

	/** Made if it does not exist */
	private function subfolder(ISimpleFolder|IAppData $folder, string $name): ISimpleFolder {
		try {
			return $folder->getFolder($name);
		} catch (NotFoundException) {
			return $folder->newFolder($name);
		}
	}

	private function isThere(ISimpleFolder $folder, string $name, array $expected): bool {
		try {
			$file = (dirname($name) === '.' ? $folder : $folder->getFolder(dirname($name)))->getFile(basename($name));
		} catch (NotFoundException) {
			return false;
		}
		if ((int)$file->getSize() !== $expected['bytes']) {
			return false;
		}
		$content = $file->read();
		if (!is_resource($content)) {
			return false;
		}
		$isSame = $this->hashOf($content) === $expected['sha256'];
		fclose($content);
		return $isSame;
	}

	/** @param resource $content */
	private function hashOf($content): string {
		$hash = hash_init('sha256');
		while (!feof($content)) {
			$piece = fread($content, self::PIECE);
			if ($piece === false) {
				break;
			}
			hash_update($hash, $piece);
		}
		return hash_final($hash);
	}

	/**
	 * Every file lies in the temporary folder first and is copied then, so for a moment it is there twice.
	 *
	 * @param array<string, array{bytes: int, sha256: string}> $files to load
	 * @throws ModelProblem before anything is loaded
	 */
	private function checkSpace(array $files): void {
		if ($files === []) {
			return;
		}
		clearstatcache();
		$sizes = array_column($files, 'bytes');
		// Has its room already
		$begun = array_sum(array_map(fn (array $expected): int => (int)@filesize($this->begunPath($expected)), $files));
		$temporary = $this->temp->getTempBaseDir();
		// Nobody can tell how much room there is in an object storage, and Nextcloud writes a second temporary file for it
		$needed = [$temporary => 2 * max($sizes) + self::RESERVE_TEMPORARY];
		if (!$this->config->getSystemValue('objectstore', null) && !$this->config->getSystemValue('objectstore_multibucket', null)) {
			$data = $this->config->getSystemValueString('datadirectory');
			$needed = $this->isSameDisk($data, $temporary)
				? [$data => array_sum($sizes) + max($sizes) + self::RESERVE]
				: [$temporary => max($sizes) + self::RESERVE_TEMPORARY, $data => array_sum($sizes) + self::RESERVE];
		}
		foreach ($needed as $place => $bytes) {
			$free = $this->freeSpace($place);
			if ($free !== null && ($place === $temporary || count($needed) === 1)) {
				$free += $begun;
			}
			if ($free !== null && $free < $bytes) {
				[$needed, $free] = [(int)ceil($bytes / 1e6), (int)floor($free / 1e6)];
				throw new ModelProblem('space', "Not enough space in $place: $needed MB are needed, $free MB are free", $needed, $free);
			}
		}
	}

	protected function isSameDisk(string $one, string $other): bool {
		return is_dir($one) && is_dir($other) && (@stat($one)['dev'] ?? null) === (@stat($other)['dev'] ?? null);
	}

	/** @return float|null null if the system does not tell. Some hosters switch the function off. */
	protected function freeSpace(string $folder): ?float {
		$free = function_exists('disk_free_space') ? @disk_free_space($folder) : false;
		return $free === false ? null : $free;
	}

	/**
	 * Another web server may be loading the same: its right file stays, whatever becomes of the own one.
	 *
	 * @throws ModelProblem and then nothing is left of it
	 */
	private function store(ISimpleFolder $folder, string $name, string $path, array $expected): void {
		if ($this->isThere($folder, $name, $expected)) {
			return;
		}
		$target = dirname($name) === '.' ? $folder : $this->subfolder($folder, dirname($name));
		$content = fopen($path, 'rb');
		try {
			try {
				$target->getFile(basename($name))->putContent($content);
			} catch (NotFoundException) {
				rewind($content);
				$target->newFile(basename($name), $content);
			}
			$problem = (int)$target->getFile(basename($name))->getSize() === $expected['bytes'] ? null : 'incomplete';
		} catch (\Exception $e) {
			$problem = $e->getMessage();
		} finally {
			if (is_resource($content)) {
				fclose($content);
			}
		}
		if ($problem === null) {
			return;
		}
		try {
			if ($this->isThere($folder, $name, $expected)) {
				return;
			}
			$target->getFile(basename($name))->delete();
		} catch (\Exception) {
			// Nothing is left of it, or its size tells that it is not whole
		}
		throw new ModelProblem('storage', sprintf('%s could not be stored: %s', $name, $problem));
	}

	/**
	 * Serve a model file for the transcription worker
	 *
	 * @param string $modelId The model identifier
	 * @param string $filename The file to serve
	 * @return FileDisplayResponse HTTP response with file content
	 * @throws InvalidArgumentException If model ID or filename is invalid
	 * @throws RuntimeException If file is not found or cannot be read
	 */
	public function serveModelFile(string $modelId, string $filename): FileDisplayResponse {
		// Validate model ID
		if (!isset(static::MODELS[$modelId])) {
			throw new InvalidArgumentException(
				sprintf('Invalid model ID "%s"', $modelId)
			);
		}

		// Validate filename
		$metadata = static::MODELS[$modelId];
		if (!isset($metadata['files'][$filename])) {
			throw new InvalidArgumentException(
				sprintf('Invalid file "%s" for model "%s"', $filename, $modelId)
			);
		}

		// Sanitize filename to prevent path traversal
		if (str_contains($filename, '..') || str_contains($filename, '\\')) {
			throw new InvalidArgumentException('Invalid filename');
		}

		try {
			$modelsFolder = $this->getModelsFolder();
			$folderName = $this->modelIdToFolderName($modelId);

			try {
				$folder = $modelsFolder->getFolder($folderName);

				// Handle subdirectories in filename (e.g., 'onnx/model.onnx')
				if (strpos($filename, '/') !== false) {
					$dirPath = dirname($filename);
					$fileName = basename($filename);
					$subfolder = $folder->getFolder($dirPath);
					$file = $subfolder->getFile($fileName);
				} else {
					$file = $folder->getFile($filename);
				}

				// Browsers would keep half a file for a year
				if ((int)$file->getSize() !== $metadata['files'][$filename]['bytes']) {
					throw new NotFoundException('Not complete');
				}

				$this->logger->debug('[Scribe] Serving model file', [
					'modelId' => $modelId,
					'file' => $filename,
					'size' => $file->getSize(),
				]);

				// Nextcloud sends it as a stream, without reading it into the memory
				$response = new FileDisplayResponse($file);
				$response->addHeader('Content-Type', $this->getMimeType($filename));
				$response->addHeader('Content-Length', (string)$file->getSize());
				$response->addHeader('Cache-Control', 'public, max-age=31536000'); // Cache for 1 year
				$response->addHeader('X-Content-Type-Options', 'nosniff');

				return $response;

			} catch (NotFoundException $e) {
				$this->logger->warning('[Scribe] Model file not found', [
					'modelId' => $modelId,
					'file' => $filename,
				]);
				throw new RuntimeException(
					sprintf('Model file "%s" not found. Please download the model first.', $filename),
					0,
					$e
				);
			}
		} catch (NotPermittedException $e) {
			$this->logger->error('[Scribe] Permission denied serving model file', [
				'modelId' => $modelId,
				'file' => $filename,
				'exception' => $e->getMessage(),
			]);
			throw new RuntimeException('Permission denied accessing model file', 0, $e);
		}
	}

	/**
	 * Get the models folder from app data
	 *
	 * @return \OCP\Files\Folder|\OC\Files\SimpleFS\SimpleFolder The models folder
	 * @throws NotPermittedException If folder cannot be accessed
	 * @throws NotFoundException If folder cannot be created
	 */
	private function getModelsFolder() {
		try {
			$folder = $this->appData->getFolder(self::MODELS_FOLDER);
		} catch (NotFoundException $e) {
			// Create models folder if it doesn't exist
			$folder = $this->appData->newFolder(self::MODELS_FOLDER);
		}

		return $folder;
	}

	/**
	 * Convert model ID to folder name
	 *
	 * @param string $modelId The model ID (e.g., 'xenova/whisper-base')
	 * @return string The folder name (e.g., 'xenova-whisper-base')
	 */
	private function modelIdToFolderName(string $modelId): string {
		return str_replace('/', '-', $modelId);
	}

	protected function buildUrl(string $modelId, string $revision, string $filename): string {
		return sprintf('%s/%s/resolve/%s/%s', self::HUGGINGFACE_BASE_URL, $modelId, $revision, $filename);
	}

	/**
	 * Goes on where it was if the connection breaks, also where an earlier load has ended. If the server cannot do that, or the
	 * pieces do not make the expected file, it begins anew.
	 *
	 * @param callable(int): mixed|null $tell how many bytes are there
	 * @throws RuntimeException
	 */
	private function loadFile(string $url, string $path, array $expected, ?callable $tell): void {
		$until = time() + self::DOWNLOAD_TIMEOUT;
		$file = @fopen($path, 'c+b');
		if ($file === false) {
			throw new RuntimeException('The temporary file cannot be written');
		}
		fseek($file, 0, SEEK_END);
		if (ftell($file) > $expected['bytes']) {
			rewind($file);
			ftruncate($file, 0);
		}
		$isWorthKeeping = false;
		try {
			for ($try = 1; ; $try++) {
				$before = ftell($file);
				['problem' => $problem, 'isFinal' => $isFinal] = $before === $expected['bytes']
					? ['problem' => null, 'isFinal' => false]
					: $this->request($url, $file, $expected['bytes'], $until - time(), $tell);
				if ($problem === null) {
					rewind($file);
					if ($this->hashOf($file) === $expected['sha256']) {
						$isWorthKeeping = true;
						return;
					}
					$problem = 'is not the expected file';
					$isFinal = $before === 0; // Put together from pieces, maybe one of them was wrong
					rewind($file);
					ftruncate($file, 0);
				}
				if (ftell($file) >= $before + self::PROGRESS) {
					$try = 1;
				}
				if ($isFinal || $try >= self::TRIES || time() >= $until) {
					$isWorthKeeping = !$isFinal && ftell($file) > 0;
					throw new RuntimeException(sprintf('%s: %s', basename($url), $problem));
				}
				$this->logger->info('[Scribe] Loading a model file goes on', ['file' => basename($url), 'problem' => $problem, 'bytes' => ftell($file)]);
				$this->pause($try);
			}
		} finally {
			fclose($file);
			if (!$isWorthKeeping) {
				@unlink($path);
			}
		}
	}

	protected function pause(int $try): void {
		sleep(2 ** $try);
	}

	/**
	 * One request for what is still missing of the file.
	 *
	 * @param resource $file stands at its end, before and afterwards
	 * @return array{problem: string|null, isFinal: bool} isFinal: another try would end in the same way
	 */
	private function request(string $url, $file, int $bytes, int $seconds, ?callable $tell): array {
		$have = ftell($file);
		$status = 0;
		$from = null;
		$stopped = null;
		$ch = curl_init($url);
		curl_setopt_array($ch, [
			CURLOPT_FOLLOWLOCATION => true,
			CURLOPT_MAXREDIRS => 5,
			CURLOPT_TIMEOUT => max(1, $seconds),
			CURLOPT_CONNECTTIMEOUT => self::CONNECT_TIMEOUT,
			CURLOPT_LOW_SPEED_LIMIT => self::MIN_BYTES_PER_SECOND,
			CURLOPT_LOW_SPEED_TIME => self::STALLED_AFTER,
			CURLOPT_SSL_VERIFYPEER => true,
			CURLOPT_SSL_VERIFYHOST => 2,
			CURLOPT_HEADERFUNCTION => function ($ch, string $line) use (&$status, &$from): int {
				if (preg_match('~^HTTP/\S+ (\d{3})~', $line, $match)) {
					[$status, $from] = [(int)$match[1], null]; // Every redirect has a head of its own
				} elseif (preg_match('~^Content-Range:\s*bytes (\d+)-~i', $line, $match)) {
					$from = (int)$match[1];
				}
				return strlen($line);
			},
			CURLOPT_WRITEFUNCTION => function ($ch, string $piece) use ($file, $bytes, $tell, &$have, &$status, &$from, &$stopped): int {
				if ($status !== 200 && $status !== 206) {
					return strlen($piece); // Only the page of an error
				}
				// The whole file once more, although only the rest was asked for
				if ($status === 200 && $have > 0) {
					rewind($file);
					ftruncate($file, 0);
					$have = 0;
				}
				if ($status === 206 && $from !== $have) {
					$stopped = 'the server has sent another part';
					return 0;
				}
				if (ftell($file) + strlen($piece) > $bytes) {
					$stopped = 'is larger than expected';
					return 0;
				}
				if (fwrite($file, $piece) !== strlen($piece)) {
					$stopped = 'the temporary file cannot be written, maybe the disk is full';
					return 0;
				}
				$tell?->__invoke(ftell($file));
				return strlen($piece);
			},
		]);
		if ($have > 0) {
			curl_setopt($ch, CURLOPT_RANGE, "$have-");
		}
		curl_exec($ch);
		$error = curl_error($ch);
		unset($ch);

		if ($stopped !== null) {
			return ['problem' => $stopped, 'isFinal' => true];
		}
		// The server knows nothing behind what is there
		if ($status === 416) {
			rewind($file);
			ftruncate($file, 0);
		}
		if ($status >= 400) {
			return ['problem' => "the server answers with $status", 'isFinal' => $status < 500 && !in_array($status, [408, 416, 429], true)];
		}
		if ($error !== '' || ftell($file) !== $bytes) {
			return ['problem' => $error ?: 'has not arrived completely', 'isFinal' => false];
		}
		return ['problem' => null, 'isFinal' => false];
	}

	/**
	 * Get MIME type for a filename
	 *
	 * @param string $filename Filename
	 * @return string MIME type
	 */
	private function getMimeType(string $filename): string {
		$extension = strtolower(pathinfo($filename, PATHINFO_EXTENSION));

		return match ($extension) {
			'onnx' => 'application/octet-stream',
			'json' => 'application/json',
			'bin' => 'application/octet-stream',
			'txt' => 'text/plain',
			default => 'application/octet-stream',
		};
	}
}
