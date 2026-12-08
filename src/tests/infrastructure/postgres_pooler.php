<?php

// Run against a disposable local PostgreSQL, never the application's database:
// docker run --rm -d --name academy-pg-regression -p 127.0.0.1:15438:5432 \
//   -e POSTGRES_PASSWORD=regression -e POSTGRES_DB=academy_regression postgres:16-alpine
// php tests/infrastructure/postgres_pooler.php
// docker stop academy-pg-regression

require __DIR__.'/../../vendor/autoload.php';
require __DIR__.'/../../bootstrap/app.php';

use Illuminate\Database\Connectors\PostgresConnector;
use Illuminate\Database\PostgresConnection;

$config = (require __DIR__.'/../../config/database.php')['connections']['pgsql'];
$config = array_replace($config, [
    'url' => null, 'host' => '127.0.0.1', 'port' => '15438',
    'database' => 'academy_regression', 'username' => 'postgres',
    'password' => 'regression', 'sslmode' => 'disable',
]);
$connector = new PostgresConnector;

// Positive control: reproduce the reported SQLSTATE when server-side statement
// state disappears, as it can between transactions in the shared pooler.
$native = $connector->connect(array_replace($config, [
    'options' => [PDO::ATTR_EMULATE_PREPARES => false],
]));
$statement = $native->prepare('SELECT CAST(? AS integer) AS value');
$statement->execute([7]);
$statement->fetchAll();
$native->exec('DEALLOCATE ALL');
try {
    $statement->execute([8]);
    throw new RuntimeException('The native-prepares regression was not reproduced.');
} catch (PDOException $error) {
    if ($error->getCode() !== '26000') {
        throw $error;
    }
}
echo "PASS: native prepares reproduce SQLSTATE 26000\n";

$pdo = $connector->connect($config);
$statement = $pdo->prepare('SELECT CAST(? AS integer) AS value');
for ($i = 0; $i < 30; $i++) {
    $pdo->exec('DEALLOCATE ALL');
    $statement->execute([$i]);
    if ((int) $statement->fetchColumn() !== $i) {
        throw new RuntimeException('Repeated parameterized execution failed.');
    }
    $statement->closeCursor();
}
echo "PASS: configured prepares survive server statement loss 30 times\n";

$db = new PostgresConnection($pdo, 'academy_regression', '', $config);
$input = "鈴木's \\ text ? :name '; SELECT 99; --";
$row = $db->selectOne('SELECT CAST(? AS text) AS text, CAST(? AS boolean) AS flag, CAST(? AS integer) AS number, CAST(? AS text) AS nullable', [$input, true, 42, null]);
if ($row->text !== $input || $row->flag !== true || $row->number !== 42 || $row->nullable !== null) {
    throw new RuntimeException('Laravel parameter binding changed values.');
}
$db->beginTransaction();
$db->statement('CREATE TEMP TABLE pooler_binding_test (id integer, value text) ON COMMIT DROP');
$db->insert('INSERT INTO pooler_binding_test (id, value) VALUES (?, ?)', [1, $input]);
$db->update('UPDATE pooler_binding_test SET value = ? WHERE id = ?', ['updated', 1]);
if ($db->selectOne('SELECT value FROM pooler_binding_test WHERE id = ?', [1])->value !== 'updated') {
    throw new RuntimeException('Parameterized writes failed.');
}
$db->rollBack();
echo "PASS: Laravel text/boolean/integer/null binding and transactional writes\n";
