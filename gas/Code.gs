/**
 * 歯科医院向け AI在庫管理アプリ - Google Apps Script
 *
 * 【セットアップ】
 * 1. スクリプトプロパティに以下を設定:
 *    - SPREADSHEET_ID: スプレッドシートのID
 *    - GEMINI_API_KEY: Gemini APIキー
 *    - ALLOWED_DOMAIN: 許可するドメイン（例: example.com）
 *
 * 2. このスクリプトをWebアプリとしてデプロイ:
 *    - 実行ユーザー: 自分
 *    - アクセス: 全員（認証はコード内で実施）
 */

// スプレッドシートの列定義
const COLUMNS = {
  INVENTORY: {
    ITEM_NAME: 0,      // A列: 商品名
    CATEGORY: 1,       // B列: カテゴリ
    QUANTITY: 2,       // C列: 現在在庫数
    UNIT: 3,           // D列: 単位
    SAFETY_STOCK: 4,   // E列: 安全在庫数
  },
  HISTORY: {
    TIMESTAMP: 0,      // A列: タイムスタンプ
    USER_EMAIL: 1,     // B列: 実行者メール
    ITEM_NAME: 2,      // C列: 商品名
    ACTION: 3,         // D列: 操作（USE/STOCK）
    CHANGE: 4,         // E列: 変動数
    AFTER_QUANTITY: 5, // F列: 変動後在庫
  }
};

const SHEET_NAMES = {
  INVENTORY: '在庫マスタ',
  HISTORY: '更新履歴'
};

/**
 * POSTリクエストを処理するメインエントリーポイント
 */
function doPost(e) {
  try {
    // CORSヘッダーを設定
    const headers = {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    };

    // リクエストボディを解析
    const requestData = JSON.parse(e.postData.contents);
    const userText = requestData.text;
    const userEmail = requestData.userEmail;

    // 認証チェック
    if (!validateUser(e, userEmail)) {
      return ContentService.createTextOutput(JSON.stringify({
        status: 'error',
        message: '認証エラー: アクセスが拒否されました。'
      }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // AIエージェントを実行
    const result = processWithAI(userText, userEmail);

    return ContentService.createTextOutput(JSON.stringify(result))
      .setMimeType(ContentService.MimeType.JSON);

  } catch (error) {
    Logger.log('doPost Error: ' + error.toString());
    return ContentService.createTextOutput(JSON.stringify({
      status: 'error',
      message: 'サーバーエラーが発生しました: ' + error.message
    }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

/**
 * OPTIONSリクエストを処理（CORS対応）
 */
function doOptions(e) {
  return ContentService.createTextOutput('')
    .setMimeType(ContentService.MimeType.JSON)
    .setHeaders({
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    });
}

/**
 * ユーザー認証の検証
 */
function validateUser(e, userEmail) {
  try {
    // スクリプトプロパティから許可ドメインを取得
    const allowedDomain = PropertiesService.getScriptProperties().getProperty('ALLOWED_DOMAIN');

    if (!allowedDomain) {
      Logger.log('ALLOWED_DOMAIN not set');
      return false;
    }

    // メールアドレスのドメインをチェック
    if (userEmail && userEmail.endsWith('@' + allowedDomain)) {
      return true;
    }

    Logger.log('User not authorized: ' + userEmail);
    return false;

  } catch (error) {
    Logger.log('validateUser Error: ' + error.toString());
    return false;
  }
}

/**
 * Gemini AIでユーザーの入力を処理
 */
function processWithAI(userText, userEmail) {
  try {
    const apiKey = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');

    if (!apiKey) {
      throw new Error('Gemini APIキーが設定されていません');
    }

    // システムプロンプト
    const systemPrompt = `あなたは歯科医院の在庫管理アシスタントです。
スタッフが自然な日本語で報告する在庫の出庫・入庫情報を解釈し、適切な処理を実行してください。

【重要な指示】
1. 出庫・入庫の報告を解釈できた場合は、必ず update_inventory 関数を呼び出してください
2. 商品名は柔軟に解釈してください（通称・略称も考慮）
3. 数量が明示されていない場合は「1」として扱ってください
4. 出庫を表す表現: 「使った」「使用した」「消費した」「減った」など
5. 入庫を表す表現: 「届いた」「入荷した」「補充した」「追加した」「買った」など
6. 在庫管理に関係ない質問には、簡潔に答えてください

【例】
- 「アローマファインを2個使いました」→ update_inventory(itemName="アローマファイン", quantity=2, action="USE")
- 「グローブMサイズが10箱届きました」→ update_inventory(itemName="グローブMサイズ", quantity=10, action="STOCK")
- 「ミラー1本使った」→ update_inventory(itemName="ミラー", quantity=1, action="USE")`;

    // Tool定義
    const tools = [{
      "name": "update_inventory",
      "description": "在庫データベースを更新します。出庫（USE）または入庫（STOCK）を記録します。",
      "parameters": {
        "type": "object",
        "properties": {
          "itemName": {
            "type": "string",
            "description": "商品名（商品マスタに登録されている名前）"
          },
          "quantity": {
            "type": "number",
            "description": "数量（正の整数）"
          },
          "action": {
            "type": "string",
            "enum": ["USE", "STOCK"],
            "description": "操作の種類。USE=出庫、STOCK=入庫"
          }
        },
        "required": ["itemName", "quantity", "action"]
      }
    }];

    // Gemini APIにリクエスト
    const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`;

    const payload = {
      "system_instruction": {
        "parts": [{ "text": systemPrompt }]
      },
      "contents": [{
        "role": "user",
        "parts": [{ "text": userText }]
      }],
      "tools": [{
        "function_declarations": tools
      }]
    };

    const options = {
      "method": "post",
      "contentType": "application/json",
      "payload": JSON.stringify(payload),
      "muteHttpExceptions": true
    };

    const response = UrlFetchApp.fetch(apiUrl, options);
    const responseData = JSON.parse(response.getContentText());

    Logger.log('Gemini Response: ' + JSON.stringify(responseData));

    // レスポンスを解析
    if (responseData.candidates && responseData.candidates.length > 0) {
      const candidate = responseData.candidates[0];

      if (candidate.content && candidate.content.parts) {
        for (const part of candidate.content.parts) {
          // Function Call がある場合
          if (part.functionCall) {
            const functionName = part.functionCall.name;
            const functionArgs = part.functionCall.args;

            if (functionName === 'update_inventory') {
              return updateInventory(
                functionArgs.itemName,
                functionArgs.quantity,
                functionArgs.action,
                userEmail
              );
            }
          }

          // テキストレスポンスの場合
          if (part.text) {
            return {
              status: 'info',
              message: part.text
            };
          }
        }
      }
    }

    // デフォルトレスポンス
    return {
      status: 'info',
      message: '申し訳ございません。もう一度具体的に教えていただけますか？\n\n例: 「アローマファインを2個使いました」'
    };

  } catch (error) {
    Logger.log('processWithAI Error: ' + error.toString());
    return {
      status: 'error',
      message: 'AI処理でエラーが発生しました: ' + error.message
    };
  }
}

/**
 * 在庫を更新（Tool関数）
 */
function updateInventory(itemName, quantity, action, userEmail) {
  const lock = LockService.getScriptLock();

  try {
    // 排他制御（30秒タイムアウト）
    lock.waitLock(30000);

    const spreadsheetId = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');

    if (!spreadsheetId) {
      throw new Error('スプレッドシートIDが設定されていません');
    }

    const ss = SpreadsheetApp.openById(spreadsheetId);
    const inventorySheet = ss.getSheetByName(SHEET_NAMES.INVENTORY);
    const historySheet = ss.getSheetByName(SHEET_NAMES.HISTORY);

    if (!inventorySheet || !historySheet) {
      throw new Error('必要なシートが見つかりません');
    }

    // 商品を検索
    const data = inventorySheet.getDataRange().getValues();
    let itemRow = -1;
    let currentQuantity = 0;
    let unit = '個';

    for (let i = 1; i < data.length; i++) { // 1行目はヘッダー
      const row = data[i];
      const name = row[COLUMNS.INVENTORY.ITEM_NAME];

      // 部分一致または完全一致で検索
      if (name && (name.includes(itemName) || itemName.includes(name))) {
        itemRow = i + 1; // 1-indexed
        currentQuantity = Number(row[COLUMNS.INVENTORY.QUANTITY]) || 0;
        unit = row[COLUMNS.INVENTORY.UNIT] || '個';
        itemName = name; // 正式名称に置き換え
        break;
      }
    }

    if (itemRow === -1) {
      return {
        status: 'error',
        message: `商品マスタに「${itemName}」が見つかりません。\n商品名を確認するか、マスタに登録してください。`
      };
    }

    // 在庫数を計算
    let newQuantity = currentQuantity;
    let change = quantity;

    if (action === 'USE') {
      newQuantity = currentQuantity - quantity;
      change = -quantity;

      // 在庫不足チェック
      if (newQuantity < 0) {
        return {
          status: 'error',
          message: `在庫が不足しています。\n現在の「${itemName}」の在庫: ${currentQuantity}${unit}\n要求数: ${quantity}${unit}`
        };
      }
    } else if (action === 'STOCK') {
      newQuantity = currentQuantity + quantity;
      change = quantity;
    } else {
      throw new Error('不正な操作: ' + action);
    }

    // 在庫マスタを更新
    inventorySheet.getRange(itemRow, COLUMNS.INVENTORY.QUANTITY + 1).setValue(newQuantity);

    // 更新履歴に記録
    const timestamp = new Date();
    const actionText = action === 'USE' ? '出庫' : '入庫';

    historySheet.appendRow([
      timestamp,
      userEmail,
      itemName,
      actionText,
      change,
      newQuantity
    ]);

    // 成功メッセージ
    const actionVerb = action === 'USE' ? '出庫しました' : '入庫しました';
    return {
      status: 'success',
      message: `✓ ${itemName}を${quantity}${unit}${actionVerb}\n\n現在の在庫: ${newQuantity}${unit}`
    };

  } catch (error) {
    Logger.log('updateInventory Error: ' + error.toString());
    return {
      status: 'error',
      message: '在庫更新でエラーが発生しました: ' + error.message
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * テスト用関数
 */
function testUpdateInventory() {
  const result = updateInventory('アローマファイン', 2, 'USE', 'test@example.com');
  Logger.log(result);
}
