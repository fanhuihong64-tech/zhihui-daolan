package com.zhijing.terminal.ui.screens

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.setValue
import androidx.compose.runtime.getValue
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.zhijing.core.design.TerminalTokens
import com.zhijing.core.server.FoundServer
import com.zhijing.terminal.R
import com.zhijing.terminal.TerminalInfo
import com.zhijing.terminal.versionLine
import com.zhijing.terminal.ui.components.BackChevron
import com.zhijing.terminal.ui.components.BackspaceGlyph
import com.zhijing.terminal.ui.components.CharKeypad
import com.zhijing.terminal.ui.components.CodeSlots
import com.zhijing.terminal.ui.components.InfoLine
import com.zhijing.terminal.ui.components.KeyCap
import com.zhijing.terminal.ui.components.LineTone
import com.zhijing.terminal.ui.components.TerminalHeader
import com.zhijing.terminal.ui.components.ToneLine
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.objects.ZjButton
import com.zhijing.terminal.ui.objects.ZjButtonLabel
import com.zhijing.terminal.ui.objects.ZjButtonVariant
import com.zhijing.terminal.ui.objects.ZjCard
import com.zhijing.terminal.ui.objects.ZjSlot
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType
import kotlinx.coroutines.launch

/** 地址键盘：字母页（含数字行）与符号页（地址用得到的字符） */
private val URL_LETTERS = listOf("1234567890", "qwertyuiop", "asdfghjkl")
private const val URL_LETTERS_LAST = "zxcvbnm"
private val URL_SYMBOLS = listOf("1234567890", ".:/-")
private const val URL_SYMBOLS_LAST = "_~"

/**
 * 服务器设置（隐藏入口：激活页长按 Logo 5 秒、维护页解锁后点「服务器地址」按钮）。
 * 先过维护密码闸（没设过先现场设 4–6 位）：还没配地址时先在同一网络里自动找（mDNS + 常用端口探测），
 * 找到的按延迟列成卡片、点一张填入并检查；找不到或手动输入时，就是地址、「测试连接」「保存」「恢复默认」。
 * 保存前必须通过 `<地址>/healthz`；已激活设备改地址后由宿主清旧凭据、回设备码页重新激活。
 */
@Composable
fun ServerSettingsScreen(
    state: ServerSettingsState,
    currentUrl: String?,
    activated: Boolean,
    info: TerminalInfo,
    onClose: () -> Unit,
) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    val scope = rememberCoroutineScope()
    // 自动发现：没配地址时进页直接找（现场不用手输 IP）；有地址就用原来的表单
    var finding by remember { mutableStateOf(false) }
    var address by remember(currentUrl) { mutableStateOf(currentUrl.orEmpty()) }
    LaunchedEffect(state.unlocked, currentUrl) {
        if (state.unlocked && currentUrl == null && state.canDiscover) finding = true
    }
    LaunchedEffect(finding) {
        if (finding) state.startDiscovery(scope) else state.cancelDiscovery()
    }
    DisposableEffect(Unit) { onDispose { state.cancelDiscovery() } }
    // 点一张发现到的服务器：填进地址栏，再走现有的 /healthz 检查（结果照旧显示在地址表单里）
    val pick: (FoundServer) -> Unit = { server ->
        state.cancelDiscovery()
        finding = false
        address = server.apiBase
        scope.launch { state.test(server.apiBase) }
    }
    val retry: () -> Unit = { state.startDiscovery(scope) }
    Column(
        Modifier
            .fillMaxSize()
            .background(c.surfacePage)
            .padding(TerminalTokens.Safe.edge),
    ) {
        TerminalHeader(stringResource(R.string.brand_name), info.versionLine())
        if (m.layout.isPortraitFamily) {
            // 竖屏：说明与当前地址放在键盘上方，与横屏左栏同一块内容，不再留一大片空白
            Column(
                Modifier.weight(1f).widthIn(max = 880.dp),
                verticalArrangement = Arrangement.Center,
            ) {
                SettingsIntro(currentUrl, info)
                Spacer(Modifier.height(40.dp))
                Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    Body(state, finding, address, { address = it }, currentUrl, activated, onClose, pick, { finding = false }, retry)
                }
            }
        } else {
            // 横屏：左边说明与当前地址，右边密码键盘或地址表单，键盘不挤出屏幕
            Row(Modifier.weight(1f).padding(top = 40.dp)) {
                Column(Modifier.weight(1f).fillMaxHeight(), verticalArrangement = Arrangement.Center) {
                    SettingsIntro(currentUrl, info)
                }
                Spacer(Modifier.width(64.dp))
                Column(
                    Modifier.weight(1f).fillMaxHeight(),
                    verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
                ) {
                    Body(state, finding, address, { address = it }, currentUrl, activated, onClose, pick, { finding = false }, retry)
                }
            }
        }
    }
}

/** 服务器设置的说明块：标题、换服务器须知、当前地址与版本（竖屏在键盘上方，横屏在左栏） */
@Composable
private fun SettingsIntro(currentUrl: String?, info: TerminalInfo) {
    val c = LocalTerminalColors.current
    Txt(stringResource(R.string.ss_title), TerminalType.title, c.textPrimary)
    Spacer(Modifier.height(24.dp))
    Txt(stringResource(R.string.ss_subtitle), TerminalType.body, c.textSecondary)
    Spacer(Modifier.height(40.dp))
    InfoLine(stringResource(R.string.ss_current), currentUrl ?: stringResource(R.string.ss_no_address))
    Spacer(Modifier.height(24.dp))
    InfoLine(stringResource(R.string.info_version), info.versionLine())
}

/** 竖屏主体；横屏放右栏 */
@Composable
private fun Body(
    state: ServerSettingsState,
    finding: Boolean,
    address: String,
    onAddress: (String) -> Unit,
    currentUrl: String?,
    activated: Boolean,
    onClose: () -> Unit,
    onPick: (FoundServer) -> Unit,
    onManual: () -> Unit,
    onRetry: () -> Unit,
) {
    when {
        !state.pinConfigured -> PinSetup(state, onClose)
        !state.unlocked -> PinGate(state, onClose)
        finding -> DiscoveryPanel(state.discovery, onPick, onManual, onRetry)
        else -> AddressForm(state, address, onAddress, activated, onClose)
    }
}

/** 首次进入：设 4–6 位维护密码（两遍一致才存，只存 SHA-256 摘要） */
@Composable
private fun PinSetup(state: ServerSettingsState, onClose: () -> Unit) {
    val c = LocalTerminalColors.current
    val scope = rememberCoroutineScope()
    var first by remember { mutableStateOf("") }
    var second by remember { mutableStateOf("") }
    var stage by remember { mutableIntStateOf(0) }
    var mismatch by remember { mutableStateOf(false) }
    val value = if (stage == 0) first else second
    val onDigit: (Char) -> Unit = { d ->
        mismatch = false
        if (value.length < 6) {
            if (stage == 0) first += d else second += d
        }
    }
    val onDelete: () -> Unit = {
        if (stage == 0) first = first.dropLast(1) else second = second.dropLast(1)
    }
    // 提示语是标签，不是状态：不带圆点；密码不一致时才换成警示色的状态行
    if (mismatch) {
        ToneLine(stringResource(if (stage == 0) R.string.ss_pin_setup else R.string.ss_pin_confirm), LineTone.DANGER)
    } else {
        Txt(stringResource(if (stage == 0) R.string.ss_pin_setup else R.string.ss_pin_confirm), TerminalType.item, c.textPrimary)
    }
    CodeSlots(value.map { '•' }.joinToString(""), 6, 6, slotWidth = 88.dp)
    CharKeypad(listOf("123", "456", "789"), onDigit, Modifier.fillMaxWidth(), columns = 3)
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(TerminalTokens.Space.control)) {
        ZjButton(
            ZjButtonVariant.Secondary,
            onClose,
            Modifier.weight(1f),
            height = TerminalTokens.Touch.primary,
            contentSpacing = 8.dp,
        ) {
            BackChevron(32.dp, LocalTerminalColors.current.textPrimary)
            ZjButtonLabel(stringResource(R.string.ss_close))
        }
        ZjButton(ZjButtonVariant.Secondary, { onDigit('0') }, Modifier.weight(1f), height = TerminalTokens.Touch.primary) {
            ZjButtonLabel("0", TerminalType.keyLabel)
        }
        ZjButton(ZjButtonVariant.Secondary, onDelete, Modifier.weight(1f), height = TerminalTokens.Touch.primary) {
            ZjButtonLabel(stringResource(R.string.ac_delete))
        }
    }
    val ready = (stage == 0 && first.length in 4..6) || (stage == 1 && second.length in 4..6)
    ZjButton(
        ZjButtonVariant.Primary,
        when {
            stage == 0 && first.length in 4..6 -> ({ stage = 1 })
            stage == 1 && second.length in 4..6 -> {
                {
                    if (first == second) {
                        state.pinStore.save(first)
                        state.onUnlock()
                    } else {
                        mismatch = true
                        first = ""
                        second = ""
                        stage = 0
                    }
                }
            }
            else -> null
        },
        Modifier.fillMaxWidth(),
        enabled = ready,
    ) {
        ZjButtonLabel(stringResource(if (stage == 0) R.string.ss_pin_next else R.string.ss_pin_save))
    }
    Spacer(Modifier.height(8.dp))
    Txt(stringResource(R.string.ss_pin_note), TerminalType.caption, c.textMuted)
}

/** 输维护密码 */
@Composable
private fun PinGate(state: ServerSettingsState, onClose: () -> Unit) {
    // 提示语是标签，不是状态：不带圆点；密码错误时才换成警示色的状态行
    if (state.wrongPin) {
        ToneLine(stringResource(R.string.mt_wrong_pin), LineTone.DANGER)
    } else {
        Txt(stringResource(R.string.mt_enter_pin), TerminalType.item, LocalTerminalColors.current.textPrimary)
    }
    CodeSlots(state.pin.map { '•' }.joinToString(""), 6, 6, slotWidth = 88.dp)
    CharKeypad(listOf("123", "456", "789"), state::onDigit, Modifier.fillMaxWidth(), columns = 3)
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(TerminalTokens.Space.control)) {
        ZjButton(
            ZjButtonVariant.Secondary,
            onClose,
            Modifier.weight(1f),
            height = TerminalTokens.Touch.primary,
            contentSpacing = 8.dp,
        ) {
            BackChevron(32.dp, LocalTerminalColors.current.textPrimary)
            ZjButtonLabel(stringResource(R.string.ss_close))
        }
        ZjButton(ZjButtonVariant.Secondary, { state.onDigit('0') }, Modifier.weight(1f), height = TerminalTokens.Touch.primary) {
            ZjButtonLabel("0", TerminalType.keyLabel)
        }
        ZjButton(ZjButtonVariant.Secondary, state::onDelete, Modifier.weight(1f), height = TerminalTokens.Touch.primary) {
            ZjButtonLabel(stringResource(R.string.ac_delete))
        }
    }
    ZjButton(
        ZjButtonVariant.Primary,
        if (state.pin.length >= 4) state::onUnlock else null,
        Modifier.fillMaxWidth(),
        enabled = state.pin.length >= 4,
    ) { ZjButtonLabel(stringResource(R.string.mt_unlock)) }
}

/** 地址表单：输入框 + 键盘 + 测试连接 / 恢复默认 / 保存 */
@Composable
private fun AddressForm(
    state: ServerSettingsState,
    address: String,
    onAddress: (String) -> Unit,
    activated: Boolean,
    onClose: () -> Unit,
) {
    val c = LocalTerminalColors.current
    val scope = rememberCoroutineScope()
    var symbols by remember { mutableStateOf(false) }
    val editable = !state.busy

    Txt(stringResource(R.string.ss_label), TerminalType.label, c.textMuted)
    Spacer(Modifier.height(12.dp))
    // 地址栏是「能填进去」的凹槽：空着时虚线，填了字收成细线
    ZjSlot(
        id = "server-address",
        modifier = Modifier.fillMaxWidth(),
        filled = address.isNotEmpty(),
        minHeight = TerminalTokens.Touch.regular,
        horizontalPadding = 28.dp,
        verticalPadding = 20.dp,
    ) {
        Txt(
            address.ifEmpty { stringResource(R.string.ss_hint) },
            TerminalType.slotSmall,
            if (address.isEmpty()) c.textMuted else c.textPrimary,
            maxLines = 1,
        )
    }
    Spacer(Modifier.height(TerminalTokens.Space.row))
    CharKeypad(
        if (symbols) URL_SYMBOLS else URL_LETTERS,
        { ch -> if (editable && address.length < 120) onAddress(address + ch) },
        Modifier.fillMaxWidth(),
    )
    // 操作行与上面 10 列键盘同列线：字母页 = 数字键 2 列 + z–m 各 1 列 + 退格 1 列；
    // 符号页 = 字母键 2 列 + 两个符号各 3 列 + 退格 2 列，正好都是 10 列
    val tail = if (symbols) URL_SYMBOLS_LAST else URL_LETTERS_LAST
    val deleteLabel = stringResource(R.string.ac_delete)
    val tailWeight = if (symbols) 3f else 1f
    val deleteWeight = if (symbols) 2f else 1f
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(TerminalTokens.Space.control)) {
        ZjButton(
            ZjButtonVariant.Secondary,
            { symbols = !symbols },
            Modifier.weight(2f),
            height = TerminalTokens.Touch.primary,
        ) {
            ZjButtonLabel(stringResource(if (symbols) R.string.wifi_letters else R.string.wifi_symbols))
        }
        tail.forEach { ch ->
            KeyCap(ch.toString(), if (editable && address.length < 120) ({ onAddress(address + ch) }) else null, Modifier.weight(tailWeight))
        }
        ZjButton(
            ZjButtonVariant.Secondary,
            if (editable) ({ onAddress(address.dropLast(1)) }) else null,
            Modifier
                .weight(deleteWeight)
                .semantics { contentDescription = deleteLabel },
            enabled = editable,
            height = TerminalTokens.Touch.primary,
            horizontalPadding = TerminalTokens.Space.tight,
        ) {
            BackspaceGlyph(40.dp, if (editable) LocalTerminalColors.current.textPrimary else LocalTerminalColors.current.textMuted)
        }
    }
    state.status?.let { (notice, tone) ->
        ToneLine(
            when (notice) {
                is SettingsNotice.Res -> stringResource(notice.id)
                is SettingsNotice.Reason -> notice.text
            },
            tone,
        )
    }
    if (activated) {
        ToneLine(stringResource(R.string.ss_reactivate), LineTone.WARNING)
    }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(TerminalTokens.Space.control)) {
        ZjButton(
            ZjButtonVariant.Secondary,
            onClose,
            Modifier.weight(1f),
            contentSpacing = 8.dp,
        ) {
            BackChevron(32.dp, LocalTerminalColors.current.textPrimary)
            ZjButtonLabel(stringResource(R.string.ss_close))
        }
        ZjButton(
            ZjButtonVariant.Secondary,
            if (editable) ({ scope.launch { state.test(address) } }) else null,
            Modifier.weight(1f),
            enabled = editable,
        ) { ZjButtonLabel(stringResource(R.string.ss_test)) }
        ZjButton(
            ZjButtonVariant.Secondary,
            if (editable) ({ scope.launch { state.restoreDefault() } }) else null,
            Modifier.weight(1f),
            enabled = editable,
        ) { ZjButtonLabel(stringResource(R.string.ss_restore)) }
        ZjButton(
            ZjButtonVariant.Primary,
            if (editable) ({ scope.launch { state.save(address) } }) else null,
            Modifier.weight(1f),
            enabled = editable,
        ) { ZjButtonLabel(stringResource(R.string.ss_save)) }
    }
}

/**
 * 局域网查找：mDNS 与端口探测的结果随时冒出来，一台一张卡片（名称 + 地址 + 延迟），点一张就填进地址栏。
 * 还在找时标题下有一条细线里来回移动的进度头（状态靠形状，句子只是弱色小注）；
 * 一台都没找到时说明这个网络里没有，并把「再找一次」放在主按钮下面。
 */
@Composable
private fun DiscoveryPanel(
    view: DiscoveryView,
    onPick: (FoundServer) -> Unit,
    onManual: () -> Unit,
    onRetry: () -> Unit,
) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    val results = when (view) {
        DiscoveryView.Idle -> emptyList()
        is DiscoveryView.Searching -> view.results
        is DiscoveryView.Done -> view.results
    }
    val searching = view is DiscoveryView.Searching
    val foundNothing = view is DiscoveryView.Done && results.isEmpty()
    Column(Modifier.fillMaxWidth()) {
        Txt(stringResource(R.string.ss_discover_title), TerminalType.label, c.textMuted)
        if (searching) {
            Spacer(Modifier.height(TerminalTokens.Space.control))
            DiscoveryActivityLine()
            Spacer(Modifier.height(TerminalTokens.Space.tight))
            Txt(stringResource(R.string.ss_discover_searching), TerminalType.caption, c.textMuted)
        }
        if (foundNothing) {
            Spacer(Modifier.height(TerminalTokens.Space.row))
            Txt(stringResource(R.string.ss_discover_empty), TerminalType.body, c.textPrimary)
        }
        if (results.isNotEmpty()) {
            Spacer(Modifier.height(TerminalTokens.Space.row))
            Column(
                Modifier
                    .fillMaxWidth()
                    .heightIn(max = m.scaled(360.dp))
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(TerminalTokens.Space.control),
            ) {
                results.forEach { server -> ServerCard(server, onPick) }
            }
        }
        Spacer(Modifier.height(TerminalTokens.Space.row))
        // 没找到时「手动输入」是唯一出路，用主按钮；还在找 / 已有结果时它是退路，用次按钮。
        // 只有空状态给「再找一次」：服务器可能刚开机、网线刚插好，重找不用退出重进。
        ZjButton(
            if (foundNothing) ZjButtonVariant.Primary else ZjButtonVariant.Secondary,
            onManual,
            Modifier.fillMaxWidth(),
        ) { ZjButtonLabel(stringResource(R.string.ss_discover_manual)) }
        if (foundNothing) {
            Spacer(Modifier.height(TerminalTokens.Space.control))
            ZjButton(ZjButtonVariant.Secondary, onRetry, Modifier.fillMaxWidth()) {
                ZjButtonLabel(stringResource(R.string.ss_discover_retry))
            }
        }
    }
}

/**
 * 进行中形状：2dp 细线里一段墨色圆头来回移动（只动绘制位置，不改宽高、不做呼吸 / 发光）。
 * 这是全页唯一允许循环动效的地方——它本身就是「正在扫」的状态记号。
 */
@Composable
private fun DiscoveryActivityLine() {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    val transition = rememberInfiniteTransition(label = "lan-search")
    val progress by transition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(1_100, easing = LinearEasing),
            repeatMode = RepeatMode.Reverse,
        ),
        label = "lan-search-head",
    )
    Canvas(
        Modifier
            .fillMaxWidth()
            .height(m.scaled(2.dp)),
    ) {
        val radius = CornerRadius(size.height / 2, size.height / 2)
        drawRoundRect(color = c.textPrimary.copy(alpha = 0.08f), cornerRadius = radius)
        val head = size.width * 0.28f
        drawRoundRect(
            color = c.textPrimary,
            topLeft = Offset((size.width - head) * progress, 0f),
            size = Size(head, size.height),
            cornerRadius = radius,
        )
    }
}

/** 一台发现到的服务器：名称、地址、延迟；整行可点，点了填入并检查。 */
@Composable
private fun ServerCard(server: FoundServer, onPick: (FoundServer) -> Unit) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    ZjCard(
        modifier = Modifier.fillMaxWidth(),
        onClick = { onPick(server) },
        contentPadding = 20.dp,
        description = "${server.name}，${server.apiBase}，${server.latencyMs} 毫秒",
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(m.scaled(4.dp))) {
                Txt(server.name, TerminalType.item, c.textPrimary, maxLines = 1)
                Txt(server.apiBase, TerminalType.caption, c.textSecondary, maxLines = 1)
            }
            Spacer(Modifier.width(TerminalTokens.Space.control))
            Txt(
                stringResource(R.string.ss_discover_latency, server.latencyMs),
                TerminalType.monoCaption,
                c.textMuted,
                maxLines = 1,
            )
        }
    }
}
