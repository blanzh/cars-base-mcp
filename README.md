# Cars Base MCP

[![Cars Base MCP quality score on Glama](https://glama.ai/mcp/servers/blanzh/cars-base-mcp/badges/score.svg)](https://glama.ai/mcp/servers/blanzh/cars-base-mcp)

Browse the seven tools and review the quality score on [Glama](https://glama.ai/mcp/servers/blanzh/cars-base-mcp), or test the server using [MCP Inspector](https://glama.ai/mcp/inspector). Published package: [cars-base-mcp](https://www.npmjs.com/package/cars-base-mcp).

Read-only MCP server for the [Cars Base REST API](https://cars-base.ru/api2). Connect car catalog data to Codex, Claude Code, Cursor and other MCP clients.

[Описание и инструкция на сайте](https://cars-base.ru/mcp?utm_source=github&utm_medium=referral&utm_campaign=mcp)

## Установка

Пакет опубликован в npm; его можно запускать без клонирования репозитория.

```bash
npx -y cars-base-mcp@0.1.2
```

Для Codex CLI: `codex mcp add cars-base -- npx -y cars-base-mcp@0.1.2`. Для Claude Code: `claude mcp add --transport stdio cars-base -- npx -y cars-base-mcp@0.1.2`.

### Установка из GitHub

Требуется Node.js 22 или новее (с npm). Сервер запускается локально через stdio; открывать порты или настраивать отдельный сервер не нужно.

```bash
git clone https://github.com/blanzh/cars-base-mcp.git
cd cars-base-mcp
npm ci --ignore-scripts
```

### Codex CLI

В каталоге `cars-base-mcp`:

```bash
codex mcp add cars-base -- node "$(pwd)/server.mjs"
codex mcp list
```

### Claude Code

```bash
claude mcp add --transport stdio cars-base -- node "$(pwd)/server.mjs"
claude mcp list
```

Перезапустите сессию клиента после добавления. Для других MCP-клиентов используйте стандартную конфигурацию stdio:

```json
{
  "mcpServers": {
    "cars-base": {
      "command": "node",
      "args": ["/absolute/path/to/cars-base-mcp/server.mjs"]
    }
  }
}
```

### Доступ к полной базе

По умолчанию используется демо-ключ `test` (те же 50 марок, что в веб-демо). Для полной базы требуется собственный действующий [ключ Cars Base](https://cars-base.ru/?utm_source=github&utm_medium=referral&utm_campaign=mcp#plans).

Создайте **вне репозитория** приватный файл, например `~/.config/cars-base/mcp.env`, с правами доступа только владельца:

```bash
mkdir -p ~/.config/cars-base
touch ~/.config/cars-base/mcp.env
chmod 600 ~/.config/cars-base/mcp.env
```

Откройте его в редакторе и укажите свой ключ как `CARS_BASE_TOKEN=ваш_ключ`. Не добавляйте файл или ключ в Git, запросы агенту или скриншоты. Для платного доступа замените команду запуска сервера:

```bash
node --env-file="$HOME/.config/cars-base/mcp.env" /absolute/path/to/cars-base-mcp/server.mjs
```

В настройках MCP укажите `command: node` и два аргумента: абсолютный путь `--env-file=/...` и абсолютный путь к `server.mjs`. Ключ передаётся только по HTTPS на официальный API Cars Base. Соблюдаются действующие лимиты и условия доступа; использование самого MCP не открывает платный каталог.

## Рабочий пример интеграции (Node.js)

Хотите попробовать MCP без IDE, LLM и платного API-ключа? Запустите [пример клиента](examples/node.mjs) из репозитория: он подключается к MCP-серверу через SDK и запрашивает данные из реального API.

```bash
git clone https://github.com/blanzh/cars-base-mcp.git
cd cars-base-mcp
npm ci --ignore-scripts
npm run example
```

По умолчанию пример находит Abarth 695, выбирает первую доступную модификацию и выводит JSON с поколением, кузовом, характеристиками и опциями. Например, полученная модификация: Abarth 695 I (2010–2017), 1.4 MT (180 л.с.). Данные могут меняться при обновлениях каталога.

Можно указать другую марку и модель:

```bash
npm run example -- BMW BMW_3ER
```

Клиент последовательно вызывает семь инструментов: `catalog_status`, `list_marks`, `list_models`, `list_generations`, `list_configurations`, `list_modifications`, `get_modification_details`. ID берутся из ответов предыдущих инструментов; результаты читаются из `structuredContent`. Поиск ограничен десятью страницами на список. Демо открывает только первые 50 марок; пример не снимает эти ограничения. Для полной базы используется собственный ключ из переменной окружения `CARS_BASE_TOKEN` (см. инструкцию выше). Не размещайте ключ в исходниках.

Пример для агента в Codex/Claude Code: «Найди через Cars Base MCP Abarth 695. Покажи доступные поколения, затем выбери одну модификацию и укажи мощность, расход топлива и коробку передач. Используй только данные инструментов, отметь неизвестные значения».

## Инструменты

| Tool | Описание |
|---|---|
| catalog_status | Дата обновления и общие счётчики |
| list_marks | Марки |
| list_models | Модели выбранной марки |
| list_generations | Поколения выбранной модели |
| list_configurations | Конфигурации поколения |
| list_modifications | Модификации конфигурации |
| get_modification_details | Характеристики и опции конкретной модификации |

Поиск работает по ID, возвращаемым предыдущими запросами. Списки возвращают `data` и `meta` (номер страницы, размер, число полученных записей, общее число доступных записей, признак демо). Начинайте с `page=1`, увеличивайте номер страницы, не меняя `pageSize`; завершайте, когда `count=0` или `page × pageSize >= total`. Максимум 25 записей на вызов (по умолчанию 10). Пустой список или `data: null` в деталях означает, что запись не найдена в доступном каталоге; не следует додумывать отсутствующие поля.

Начиная с версии 0.1.1, каждый инструмент также объявляет `outputSchema` и возвращает структурированный JSON (`structuredContent`) вместе с прежним текстовым JSON. Нет произвольных запросов к базе, выгрузок файлов или операций записи. Доступ и ограничения демо не меняются.

Пример запроса агенту: «Через cars-base найди BMW 3 серии, выбери подходящее поколение и покажи технические характеристики конкретной модификации. Не выдумывай отсутствующие сведения».

В версии 0.1.2 исправлена обработка полей, для которых API возвращает `null`, и добавлен рабочий пример интеграции.

## Tests

```bash
npm test
```

Тесты используют реальное публичное API с демо-ключом и отдельным заведомо неверным ключом. Проверяют MCP-инициализацию, схемы всех 7 инструментов, совпадение структурированного и текстового JSON, пагинацию и границу 50 марок, получение модификации, неизвестные ID и ограничение доступа.

## English

Install Node.js 22+, clone this repository, and run `npm ci --ignore-scripts` in its root directory. Configure your MCP client to run `node /absolute/path/to/cars-base-mcp/server.mjs` (stdio). The default is the existing Cars Base demo. For paid access, set `CARS_BASE_TOKEN` in a private environment file outside the repository and launch Node with `--env-file=/absolute/private/path`. No tokens should be committed. The MCP server is a read-only wrapper around the existing public HTTPS REST API; existing demo restrictions and API limits still apply. Since v0.1.1, tools declare output schemas and return structured JSON alongside the original text JSON. Lists expose page, pageSize, count, total and demoMode metadata; unknown IDs return an empty list or null detail. Missing attributes are not inferred.

### Runnable Node.js example

From a fresh checkout, run `npm ci --ignore-scripts` and `npm run example` (Node.js 22+).
The [sample MCP client](examples/node.mjs) connects over stdio, finds Abarth 695, selects the first available generation/body/trim, and prints real specifications and equipment as JSON. No AI model or paid API key is needed for the demo. Try `npm run example -- BMW BMW_3ER`. It uses identifiers returned by preceding tool calls, stops after at most ten pages per search, and respects the existing 50-make demo. Select the exact generation and trim in a real application. For paid access, supply your own token through a private environment file as described above.

## License / Лицензия

MIT applies only to the MCP adapter source code, its integration example and its documentation in this repository. It does not grant rights to the Cars Base database, API service, photos, logos, commercial exports or API keys. Catalog data and paid access remain subject to the [Cars Base terms](https://cars-base.ru/public-offer).

Лицензия MIT распространяется только на код, пример интеграции и документацию MCP-адаптера в этом репозитории. Она не предоставляет прав на базу данных Cars Base, API-сервис, фотографии, логотипы, коммерческие выгрузки и ключи доступа. Условия использования данных и платного доступа остаются прежними.
