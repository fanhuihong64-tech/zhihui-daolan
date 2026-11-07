package com.zhijing.terminal.provisioning

import java.net.URLDecoder

/** 手机配网页的 HTML 与表单解析（纯函数，可单测）。 */
object ProvisionPage {
    fun form(ssids: List<String>, error: String? = null): String {
        val options = ssids.take(20).joinToString("") { "<option value=\"${esc(it)}\">" }
        val err = error?.let { "<p class=\"err\">${esc(it)}</p>" }.orEmpty()
        return page(
            """
            <h1>给知径终端配网</h1>
            <p class="sub">填写终端要连接的 Wi‑Fi，提交后终端会关闭热点并自动连接</p>
            $err
            <form method="post" action="/submit">
              <label>Wi‑Fi 名称<input name="ssid" list="ssids" required maxlength="32" autocomplete="off"></label>
              <datalist id="ssids">$options</datalist>
              <label>Wi‑Fi 密码<input name="password" type="password" maxlength="63" autocomplete="off"></label>
              <label>服务器地址（私有化部署才需要，可留空）<input name="server" type="url" placeholder="https://"></label>
              <button type="submit">提交给终端</button>
            </form>
            """.trimIndent(),
        )
    }

    fun done(ssid: String): String = page(
        """
        <h1>已提交</h1>
        <p class="sub">终端正在连接「${esc(ssid)}」。手机会断开终端热点，回到原来的网络即可</p>
        """.trimIndent(),
    )

    private fun page(body: String) = """
        <!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width,initial-scale=1">
        <title>知径终端配网</title>
        <style>
        body{margin:0;padding:32px 20px;background:#141B24;color:#E3E8EE;font:17px/1.5 system-ui,sans-serif}
        h1{font-size:26px;font-weight:500;margin:0 0 8px}.sub{color:#A9B6C6;margin:0 0 24px}
        label{display:block;margin:0 0 16px;color:#A9B6C6;font-size:15px}
        input{display:block;box-sizing:border-box;width:100%;margin-top:6px;padding:14px;border-radius:12px;border:1px solid rgba(227,232,238,.12);background:#1A2330;color:#E3E8EE;font-size:17px}
        button{width:100%;padding:16px;border:0;border-radius:14px;background:#E3E8EE;color:#141B24;font-size:17px;font-weight:500}
        .err{color:#EE6E8A}
        </style></head><body>$body</body></html>
    """.trimIndent()

    private fun esc(s: String) = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")

    /** application/x-www-form-urlencoded */
    fun parseForm(body: String): Map<String, String> =
        body.split('&').filter { it.isNotEmpty() }.associate { pair ->
            val i = pair.indexOf('=')
            val k = if (i < 0) pair else pair.substring(0, i)
            val v = if (i < 0) "" else pair.substring(i + 1)
            URLDecoder.decode(k, "UTF-8") to URLDecoder.decode(v, "UTF-8")
        }

    /** 表单 → zhijing-net.json 同构的 JSON，交给 NetConfigParser 统一校验 */
    fun toNetJson(form: Map<String, String>): String {
        val ssid = form["ssid"].orEmpty().trim()
        val password = form["password"].orEmpty()
        val server = form["server"].orEmpty().trim()
        val wifi = if (ssid.isEmpty()) "" else "\"wifi\":{\"ssid\":${q(ssid)},\"password\":${q(password)}}"
        val srv = if (server.isEmpty()) "" else "\"server\":${q(server)}"
        return "{" + listOf(wifi, srv).filter { it.isNotEmpty() }.joinToString(",") + "}"
    }

    private fun q(s: String) = kotlinx.serialization.json.JsonPrimitive(s).toString()
}
