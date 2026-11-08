package com.zhijing.terminal.guide

import android.util.Log
import com.zhijing.core.content.ContentSlots
import com.zhijing.core.content.FilePackageSource
import com.zhijing.core.content.GuideContent
import com.zhijing.core.content.ImportResult
import com.zhijing.core.content.LoadedPackage
import com.zhijing.core.content.PackageSource
import com.zhijing.core.content.PackageStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.io.File

/**
 * 内容装载（本地、U 盘、网络下发；网络下发由 [com.zhijing.core.content.ContentUpdater] 经 [ContentSlots] 接进来）：
 * - 启动时读当前槽；
 * - 每 5 秒看一次可移动存储根目录的 `zhijing-content.zip`（完整包）与 `zhijing-content-delta.zip`（差分包），
 *   文件变了（大小 + 修改时间）就导入；校验全过才切换，任何一步失败都保持当前版本。
 */
class ContentSync(
    private val store: PackageStore,
    private val scope: CoroutineScope,
    private val usbRoots: () -> List<File>,
) : ContentSlots {
    private val _content = MutableStateFlow<GuideContent?>(null)
    val content: StateFlow<GuideContent?> = _content
    private val _last = MutableStateFlow<ImportResult?>(null)
    val lastImport: StateFlow<ImportResult?> = _last
    private val lock = Mutex()
    private val seen = mutableSetOf<String>()

    fun start() {
        scope.launch(Dispatchers.IO) {
            lock.withLock { _content.value = runCatching { store.active()?.let(::GuideContent) }.getOrNull() }
            while (true) {
                runCatching { scanUsb() }.onFailure { Log.w(TAG, "U 盘内容检查失败：${it.javaClass.simpleName}") }
                delay(USB_POLL_MS)
            }
        }
    }

    private suspend fun scanUsb() {
        for (root in usbRoots()) {
            for ((name, delta) in listOf(FULL to false, DELTA to true)) {
                val file = File(root, name)
                if (!file.isFile) continue
                val fingerprint = "${file.path}:${file.length()}:${file.lastModified()}"
                if (!seen.add(fingerprint)) continue
                importFrom(FilePackageSource(file), delta)
            }
        }
    }

    /** 导入一个包（U 盘、本地文件，以后的网络下载），成功后界面立即换成新内容 */
    suspend fun importFrom(source: PackageSource, delta: Boolean): ImportResult = lock.withLock {
        val result = if (delta) store.importDelta(source) else store.importPackage(source)
        _last.value = result
        when (result) {
            is ImportResult.Activated -> _content.value = GuideContent(result.pkg)
            is ImportResult.Unchanged -> if (_content.value == null) _content.value = GuideContent(result.pkg)
            is ImportResult.Failed -> Log.w(TAG, "内容包导入失败 ${result.errorKey}：${result.detail}")
        }
        result
    }

    suspend fun rollback(): Boolean = switchBack() != null

    /** 心跳里的内容版本：`v<序号> <内容哈希前 12 位>`；还没有内容为 null */
    fun versionLabel(): String? = _content.value?.manifest?.let { "v${it.releaseSeq} ${it.contentHash.take(12)}" }

    override fun activeContentHash(): String? = store.activeContentHash()

    override fun previousContentHash(): String? = store.previousContentHash()

    override fun precheck(file: File, delta: Boolean, expectedContentHash: String): ImportResult.Failed? =
        store.precheck(FilePackageSource(file), delta, expectedContentHash)

    /** 网络下发的包：导入并切换，主界面随 [content] 热重载（不重启 App） */
    override suspend fun install(file: File, delta: Boolean): ImportResult = importFrom(FilePackageSource(file), delta)

    /** 内容包 v1.1 设备层：下发指定的设备位变了就重读当前版本（「您在这里」、屏幕方向随之更新，不重启） */
    override suspend fun selectDevice(slotId: String?) {
        lock.withLock {
            if (store.selectSlot(slotId)) reloadLocked()
        }
    }

    /** 激活后知道本机设备 ID：没有下发指定设备位时，按清单里登记的设备认领设备层 */
    suspend fun setDeviceId(deviceId: String?) {
        lock.withLock {
            if (store.deviceId == deviceId) return@withLock
            store.deviceId = deviceId
            if (_content.value != null) reloadLocked()
        }
    }

    private fun reloadLocked() {
        runCatching { store.active()?.let(::GuideContent) }.getOrNull()?.let { _content.value = it }
    }

    override suspend fun switchBack(): LoadedPackage? = lock.withLock {
        val pkg = store.rollback() ?: return@withLock null
        _content.value = GuideContent(pkg)
        pkg
    }

    companion object {
        const val FULL = "zhijing-content.zip"
        const val DELTA = "zhijing-content-delta.zip"
        private const val USB_POLL_MS = 5_000L
        private const val TAG = "ContentSync"
    }
}
