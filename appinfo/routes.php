<?php

declare(strict_types=1);

return [
    'routes' => [
        // Main page
        ['name' => 'page#index', 'url' => '/', 'verb' => 'GET'],

        // Settings
        ['name' => 'settings#get', 'url' => '/api/settings', 'verb' => 'GET'],
        ['name' => 'settings#update', 'url' => '/api/settings', 'verb' => 'PUT'],

        ['name' => 'settings#addWord', 'url' => '/api/words', 'verb' => 'POST'],

        // Admin settings
        ['name' => 'admin#update', 'url' => '/admin/settings', 'verb' => 'PUT'],
        ['name' => 'admin#checkServer', 'url' => '/admin/check-server', 'verb' => 'POST'],

        ['name' => 'transcript#show', 'url' => '/api/transcripts/{fileId}', 'verb' => 'GET'],
        ['name' => 'transcript#release', 'url' => '/api/transcripts/{fileId}/release', 'verb' => 'POST'],

        // Calls in Talk
        ['name' => 'talk#show', 'url' => '/api/talk/{token}', 'verb' => 'GET'],
        ['name' => 'talk#transcripts', 'url' => '/api/talk/{token}/transcripts', 'verb' => 'GET'],
        ['name' => 'talk#agenda', 'url' => '/api/talk/{token}/agenda', 'verb' => 'GET'],
        ['name' => 'call_notes#announce', 'url' => '/api/talk/{token}/transcript', 'verb' => 'PUT'],
        ['name' => 'call_notes#remove', 'url' => '/api/talk/{token}/transcript', 'verb' => 'DELETE'],
        ['name' => 'call_notes#read', 'url' => '/api/call-notes/{id}', 'verb' => 'GET'],
        ['name' => 'call_notes#write', 'url' => '/api/call-notes/{id}', 'verb' => 'PUT'],
        ['name' => 'call_notes#join', 'url' => '/api/call-notes/{id}/join', 'verb' => 'POST'],

        // Minutes from Word templates
        ['name' => 'template#index', 'url' => '/api/templates', 'verb' => 'GET'],
        ['name' => 'minutes#create', 'url' => '/api/minutes', 'verb' => 'POST'],
        ['name' => 'template#add', 'url' => '/admin/templates', 'verb' => 'POST'],
        ['name' => 'template#download', 'url' => '/admin/templates/{id}', 'verb' => 'GET'],
        ['name' => 'template#delete', 'url' => '/admin/templates/{id}', 'verb' => 'DELETE'],

        // More accurate transcript after the recording
        ['name' => 'recording#create', 'url' => '/api/recordings', 'verb' => 'POST'],
        ['name' => 'recording#status', 'url' => '/api/recordings', 'verb' => 'GET'],
        ['name' => 'recording#addChunk', 'url' => '/api/recordings/{id}/chunks/{number}', 'verb' => 'PUT'],
        ['name' => 'recording#copy', 'url' => '/api/recordings/{id}/copy', 'verb' => 'POST'],
        ['name' => 'recording#finish', 'url' => '/api/recordings/{id}/finish', 'verb' => 'POST'],
        ['name' => 'recording#apply', 'url' => '/api/recordings/{id}/apply', 'verb' => 'POST'],
        ['name' => 'recording#delete', 'url' => '/api/recordings/{id}', 'verb' => 'DELETE'],
        // AI for texts
        ['name' => 'ai_task#create', 'url' => '/api/ai-tasks', 'verb' => 'POST'],
        ['name' => 'admin#updateText', 'url' => '/admin/text', 'verb' => 'PUT'],
        ['name' => 'admin#checkText', 'url' => '/admin/text/check', 'verb' => 'POST'],

        ['name' => 'admin#updateSpeech', 'url' => '/admin/speech', 'verb' => 'PUT'],
        ['name' => 'admin#checkSpeech', 'url' => '/admin/speech/check', 'verb' => 'POST'],
        ['name' => 'admin#nextcloudState', 'url' => '/admin/nextcloud-state', 'verb' => 'GET'],

        // Model Management API
        ['name' => 'model#status', 'url' => '/api/models/status', 'verb' => 'GET'],
        ['name' => 'model#download', 'url' => '/api/models/download', 'verb' => 'POST'],
        ['name' => 'model#serveFile', 'url' => '/api/models/serve', 'verb' => 'GET'],
    ],
];
