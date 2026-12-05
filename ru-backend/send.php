<?php
declare(strict_types=1);

/**
 * Российский обработчик заявок с сайта «Ажур Студия» (152-ФЗ).
 * 1) Проверяет CORS строго для домена фронтенда на GitHub Pages.
 * 2) Валидирует и санитизирует JSON (name, phone, comment, source, details).
 * 3) Первично записывает персональные данные в локальную БД MySQL в РФ (PDO).
 * 4) Отправляет уведомление через cURL в Bot API мессенджера MAX.
 */

// =====================================================================
// НАСТРОЙКИ (заполните после регистрации российского PHP/MySQL-хостинга)
// =====================================================================

// Строго разрешённый домен GitHub Pages (Origin без пути!)
$GITHUB_PAGES_ORIGIN = 'https://js1nelow.github.io';
// Дополнительный собственный домен (если подключите к GitHub Pages позже)
$ALLOWED_ORIGINS = [
    $GITHUB_PAGES_ORIGIN,
    'https://xn--80aifj4ajhigd.xn--p1ai',     // https://ажурстудио.рф
    'https://www.xn--80aifj4ajhigd.xn--p1ai', // https://www.ажурстудио.рф
];

// Параметры подключения к MySQL на российском хостинге (Sprinthost / Beget и др.)
$DB_HOST    = 'localhost';
$DB_NAME    = 'YOUR_DB_NAME';
$DB_USER    = 'YOUR_DB_USER';
$DB_PASS    = 'YOUR_DB_PASSWORD';
$DB_CHARSET = 'utf8mb4';

// Параметры бота мессенджера MAX
$MAX_BOT_TOKEN = 'YOUR_MAX_BOT_TOKEN';
$MAX_USER_ID   = 'YOUR_MAX_USER_ID';
$MAX_USER_ID_2 = ''; // Необязательно: второй получатель в MAX (например, ID второго мастера)

// =====================================================================
// УТИЛИТЫ ОТВЕТА И CORS
// =====================================================================

header('Content-Type: application/json; charset=utf-8');
header('Vary: Origin');

function sendJson(int $statusCode, array $payload): void
{
    http_response_code($statusCode);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE);
    exit;
}

function sanitizeText(?string $value, int $maxLength): string
{
    if ($value === null) {
        return '';
    }
    $clean = trim(strip_tags($value));
    $clean = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', $clean) ?? '';
    return mb_substr($clean, 0, $maxLength, 'UTF-8');
}

// Обработка CORS строго для разрешённых доменов
$requestOrigin = $_SERVER['HTTP_ORIGIN'] ?? '';
if ($requestOrigin !== '') {
    if (in_array($requestOrigin, $ALLOWED_ORIGINS, true)) {
        header("Access-Control-Allow-Origin: {$requestOrigin}");
        header('Access-Control-Allow-Methods: POST, OPTIONS');
        header('Access-Control-Allow-Headers: Content-Type');
        header('Access-Control-Max-Age: 86400');
    } else {
        sendJson(403, [
            'status' => 'error',
            'error'  => 'Доступ с данного источника запрещён политикой CORS.',
        ]);
    }
} else {
    header("Access-Control-Allow-Origin: {$GITHUB_PAGES_ORIGIN}");
    header('Access-Control-Allow-Methods: POST, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type');
}

// Preflight-запрос OPTIONS
if (($_SERVER['REQUEST_METHOD'] ?? '') === 'OPTIONS') {
    http_response_code(204);
    exit;
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    sendJson(405, [
        'status' => 'error',
        'error'  => 'Метод не поддерживается. Используйте POST.',
    ]);
}

// =====================================================================
// ЧТЕНИЕ И ВАЛИДАЦИЯ JSON
// =====================================================================

$rawBody = file_get_contents('php://input');
if ($rawBody === false || $rawBody === '') {
    sendJson(400, [
        'status' => 'error',
        'error'  => 'Пустое тело запроса.',
    ]);
}

$input = json_decode($rawBody, true);
if (!is_array($input)) {
    sendJson(400, [
        'status' => 'error',
        'error'  => 'Некорректный формат JSON.',
    ]);
}

// Защита от ботов (honeypot)
if (!empty($input['user_website_check'])) {
    sendJson(200, ['status' => 'ok']);
}

$name    = sanitizeText(isset($input['name']) ? (string)$input['name'] : '', 100);
$phone   = sanitizeText(isset($input['phone']) ? (string)$input['phone'] : '', 32);
$comment = sanitizeText(isset($input['comment']) ? (string)$input['comment'] : '', 1000);
$source  = sanitizeText(isset($input['source']) ? (string)$input['source'] : '', 120);
$details = sanitizeText(isset($input['details']) ? (string)$input['details'] : '', 500);

$phoneDigits = preg_replace('/\D+/', '', $phone) ?? '';
if (strlen($phoneDigits) < 10 || strlen($phoneDigits) > 15) {
    sendJson(400, [
        'status' => 'error',
        'error'  => 'Укажите корректный номер телефона.',
    ]);
}

$clientIp = substr((string)($_SERVER['REMOTE_ADDR'] ?? ''), 0, 45);

// =====================================================================
// 1. ПЕРВИЧНАЯ ЗАПИСЬ В РОССИЙСКУЮ БД MYSQL (PDO, 152-ФЗ)
// =====================================================================

try {
    $dsn = "mysql:host={$DB_HOST};dbname={$DB_NAME};charset={$DB_CHARSET}";
    $pdo = new PDO($dsn, $DB_USER, $DB_PASS, [
        PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES   => false,
    ]);

    $stmt = $pdo->prepare(
        'INSERT INTO `leads` (`name`, `phone`, `comment`, `source`, `details`, `ip_address`)
         VALUES (:name, :phone, :comment, :source, :details, :ip_address)'
    );

    $stmt->execute([
        ':name'       => $name,
        ':phone'      => $phone,
        ':comment'    => $comment !== '' ? $comment : null,
        ':source'     => $source,
        ':details'    => $details,
        ':ip_address' => $clientIp,
    ]);

    $leadId = (int)$pdo->lastInsertId();
} catch (Throwable $e) {
    error_log('[azhur-send.php] MySQL Error: ' . $e->getMessage());
    sendJson(500, [
        'status' => 'error',
        'error'  => 'Внутренняя ошибка при сохранении заявки.',
    ]);
}

// =====================================================================
// 2. УВЕДОМЛЕНИЕ В МЕССЕНДЖЕР MAX ЧЕРЕЗ cURL
// =====================================================================

$lines = ["🔥 Новая заявка с сайта №{$leadId}!"];
if ($source !== '') {
    $lines[] = "Форма: {$source}";
}
if ($name !== '') {
    $lines[] = "Имя: {$name}";
}
$lines[] = "Телефон: {$phone}";
if ($details !== '') {
    $lines[] = "Детали: {$details}";
}
if ($comment !== '') {
    $lines[] = "Комментарий: {$comment}";
}
$messageText = implode("\n", $lines);

$maxNotified = false;
$maxRecipients = array_values(array_filter([$MAX_USER_ID, $MAX_USER_ID_2], static function ($id) {
    return is_string($id) && $id !== '' && $id !== 'YOUR_MAX_USER_ID';
}));

if ($MAX_BOT_TOKEN !== 'YOUR_MAX_BOT_TOKEN' && count($maxRecipients) > 0) {
    foreach ($maxRecipients as $recipientId) {
        $maxUrl = 'https://platform-api.max.ru/messages?user_id=' . rawurlencode($recipientId);
        $ch = curl_init($maxUrl);
        curl_setopt_array($ch, [
            CURLOPT_POST           => true,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT        => 10,
            CURLOPT_HTTPHEADER     => [
                'Content-Type: application/json',
                'Authorization: ' . $MAX_BOT_TOKEN,
            ],
            CURLOPT_POSTFIELDS     => json_encode(['text' => $messageText], JSON_UNESCAPED_UNICODE),
        ]);

        $maxResponse = curl_exec($ch);
        $maxHttpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $curlErr     = curl_error($ch);
        curl_close($ch);

        if ($curlErr !== '' || $maxHttpCode < 200 || $maxHttpCode >= 300) {
            error_log("[azhur-send.php] MAX API error [{$recipientId}] (HTTP {$maxHttpCode}): {$curlErr} {$maxResponse}");
        } else {
            $maxNotified = true;
        }
    }
}

sendJson(200, [
    'status'       => 'ok',
    'lead_id'      => $leadId,
    'max_notified' => $maxNotified,
]);
