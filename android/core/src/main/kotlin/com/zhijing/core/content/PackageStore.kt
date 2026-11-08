package com.zhijing.core.content

import com.zhijing.core.generated.pkg.PackageDevice
import com.zhijing.core.generated.pkg.PackageManifest
import com.zhijing.core.generated.pkg.PackagePois
import com.zhijing.core.generated.pkg.PackageRoutes
import com.zhijing.core.generated.pkg.PackageSpaces
import kotlinx.serialization.Serializable
import java.io.File
import java.io.InputStream
import java.util.zip.ZipInputStream

/** 一个已校验、可读的内容版本（槽里的 json + 共享的内容寻址 blobs）。 */
class LoadedPackage(
    val slot: String,
    val manifest: PackageManifest,
    val spaces: PackageSpaces,
    val pois: PackagePois,
    val routes: PackageRoutes,
    val device: PackageDevice?,
    private val slotDir: File,
    private val blobDir: File,
) {
    /** 包内路径 → 本地文件（blobs/ 下的在共享目录） */
    fun file(path: String): File = if (path.startsWith("blobs/")) File(blobDir, path.removePrefix("blobs/")) else File(slotDir, path)
}

/** 导入结果。失败原因用稳定的错误键（上报回执、后台按错误目录渲染）。 */
sealed interface ImportResult {
    data class Activated(val pkg: LoadedPackage, val replaced: String?) : ImportResult
    data class Unchanged(val pkg: LoadedPackage) : ImportResult
    data class Failed(val errorKey: String, val detail: String) : ImportResult
}

/** 内容包来源：本地文件、U 盘、网络下发（M3 同步引擎实现网络这一种）。 */
interface PackageSource {
    /** 读包的字节流（zip）；null 表示来源里没有包 */
    fun open(): InputStream?
    val label: String
}

class FilePackageSource(private val file: File) : PackageSource {
    override fun open(): InputStream? = if (file.isFile) file.inputStream() else null
    override val label: String get() = file.path
}

/** 逐文件校验进度：已校验 [checked] / 共 [total] 个，刚校验完的是 [path]（进度页显示「当前文件」） */
fun interface FileCheckListener {
    fun onFile(checked: Int, total: Int, path: String)
}

@Serializable
private data class SlotState(val active: String? = null, val previous: String? = null)

/** 下发指令指定的设备位（内容包 v1.1 设备层）；U 盘导入沿用最后一次收到的 */
@Serializable
private data class DeviceSelection(val slotId: String? = null)

/**
 * 终端内容存储（docs/内容包格式.md §6）：
 *
 * ```
 * <root>/slots/a/  <root>/slots/b/   两个槽，各放一个版本的 manifest.json / manifest.sig / *.json
 * <root>/blobs/<sha256>.<ext>        内容寻址的大文件（底图、图片、音频），两个槽共享
 * <root>/staging/                    导入时的解包区
 * <root>/state.json                  当前槽与上一槽；写临时文件后 rename，断电不会写坏
 * ```
 *
 * 导入：解包到暂存区 → 验签（keyId 必须在信任列表）→ 逐文件校验大小与 SHA-256 → 重算内容哈希 →
 * 写进备用槽、blobs 进共享目录 → 翻转 state.json（原子）→ 读一遍自检，失败自动翻回。
 * 差分包：基于当前槽补齐未变的文件，再走同样的校验。只保留当前与上一版本，之后回收不再引用的 blobs。
 */
class PackageStore(private val root: File, private val trust: PackageTrust) {
    private val slotsDir = File(root, "slots")
    private val blobDir = File(root, "blobs")
    private val stagingDir = File(root, "staging")
    private val stateFile = File(root, "state.json")
    private val selectionFile = File(root, "device-layer.json")

    /** 本机设备 ID（激活后才有）：没有下发指定设备位时，按清单里登记的设备认领设备层 */
    @Volatile
    var deviceId: String? = null

    /** 当前选用的设备位（下发指令 updateContent.slotId，持久化，断电重启后照用） */
    fun selectedSlot(): String? =
        runCatching { ContentFormat.json.decodeFromString(DeviceSelection.serializer(), selectionFile.readText()).slotId }.getOrNull()

    /** 记下设备位；返回是否有变化（变了而内容没变时调用方重新读一次当前版本即可换「您在这里」） */
    @Synchronized
    fun selectSlot(slotId: String?): Boolean {
        if (selectedSlot() == slotId) return false
        root.mkdirs()
        val tmp = File(root, "device-layer.json.tmp")
        tmp.writeText(ContentFormat.json.encodeToString(DeviceSelection.serializer(), DeviceSelection(slotId)))
        if (!tmp.renameTo(selectionFile)) {
            selectionFile.delete()
            tmp.renameTo(selectionFile)
        }
        return true
    }

    @Synchronized
    fun active(): LoadedPackage? = state().active?.let { load(it) }

    @Synchronized
    fun previousSlot(): String? = state().previous

    /** 当前槽的内容哈希（只读清单，不加载整包）；没有内容时为 null */
    @Synchronized
    fun activeContentHash(): String? = state().active?.let(::slotHash)

    /** 上一槽的内容哈希（回滚目标是它时可本地秒切）；没有上一版本时为 null */
    @Synchronized
    fun previousContentHash(): String? = state().previous?.let(::slotHash)

    private fun slotHash(slot: String): String? = runCatching {
        ContentFormat.parseManifest(File(File(slotsDir, slot), ContentFormat.MANIFEST).readBytes()).contentHash
    }.getOrNull()

    /**
     * 切换前的快速预检（网络下发「空闲时切换」用：先确认包可用再等空闲）：只读 zip 里的
     * manifest.json / manifest.sig / delta.json，检查格式、签名、内容哈希与期望一致、差分基线等于当前版本。
     * 逐文件哈希仍在导入时做。通过返回 null，否则返回失败（错误键同导入）。
     */
    @Synchronized
    fun precheck(source: PackageSource, delta: Boolean, expectedContentHash: String): ImportResult.Failed? {
        val input = source.open() ?: return ImportResult.Failed("PACKAGE_NOT_FOUND", source.label)
        return try {
            var manifestBytes: ByteArray? = null
            var sig: String? = null
            var deltaBytes: ByteArray? = null
            ZipInputStream(input.buffered()).use { zip ->
                while (true) {
                    val entry = zip.nextEntry ?: break
                    if (!ContentFormat.safePath(entry.name)) throw PackageError("PACKAGE_INVALID", "不安全的路径 ${entry.name}")
                    when (entry.name) {
                        ContentFormat.MANIFEST -> manifestBytes = zip.readBytes()
                        ContentFormat.SIGNATURE -> sig = zip.readBytes().toString(Charsets.UTF_8)
                        ContentFormat.DELTA -> deltaBytes = zip.readBytes()
                    }
                }
            }
            val bytes = manifestBytes ?: throw PackageError("PACKAGE_INVALID", "缺 manifest.json")
            val signature = sig ?: throw PackageError("SIGNATURE_MISSING", "缺 manifest.sig")
            val manifest = runCatching { ContentFormat.parseManifest(bytes) }
                .getOrElse { throw PackageError("PACKAGE_INVALID", "清单无法解析：${it.message}") }
            if (manifest.format != ContentFormat.FORMAT || manifest.formatVersion != ContentFormat.FORMAT_VERSION) {
                throw PackageError("FORMAT_UNSUPPORTED", "${manifest.format} v${manifest.formatVersion}")
            }
            val key = trust.keyFor(manifest.keyId) ?: throw PackageError("SIGNATURE_UNTRUSTED", "签名密钥 ${manifest.keyId} 不在信任列表")
            if (!ContentFormat.verifyManifest(bytes, signature, key)) throw PackageError("SIGNATURE_INVALID", "清单签名校验失败")
            if (ContentFormat.contentHashOf(manifest.files) != manifest.contentHash) throw PackageError("HASH_MISMATCH", "内容哈希与文件清单不符")
            if (manifest.contentHash != expectedContentHash) throw PackageError("HASH_MISMATCH", "包的内容哈希与下发要求的版本不一致")
            if (delta) {
                val d = deltaBytes?.let { runCatching { ContentFormat.parseDelta(it) }.getOrNull() }
                    ?: throw PackageError("DELTA_INVALID", "差分包缺 delta.json")
                val current = state().active?.let(::slotHash) ?: throw PackageError("DELTA_NO_BASE", "终端还没有可用版本，不能应用差分包")
                if (d.baseContentHash != current) throw PackageError("DELTA_BASE_MISMATCH", "差分包基于 ${d.baseContentHash.take(12)}，终端当前是 ${current.take(12)}")
            }
            null
        } catch (e: PackageError) {
            ImportResult.Failed(e.key, e.message ?: "")
        } catch (e: Exception) {
            ImportResult.Failed("PACKAGE_UNREADABLE", e.message ?: e.javaClass.simpleName)
        }
    }

    /** 导入完整包（zip 流）；[onFile] 收到逐文件校验进度 */
    @Synchronized
    fun importPackage(source: PackageSource, onFile: FileCheckListener? = null): ImportResult {
        val input = source.open() ?: return ImportResult.Failed("PACKAGE_NOT_FOUND", source.label)
        return try {
            resetStaging()
            input.use { unzip(it, stagingDir) }
            commitStaging(onFile)
        } catch (e: PackageError) {
            ImportResult.Failed(e.key, e.message ?: "")
        } catch (e: Exception) {
            ImportResult.Failed("PACKAGE_UNREADABLE", e.message ?: e.javaClass.simpleName)
        } finally {
            stagingDir.deleteRecursively()
        }
    }

    /** 导入差分包：必须基于当前版本；[onFile] 收到逐文件校验进度 */
    @Synchronized
    fun importDelta(source: PackageSource, onFile: FileCheckListener? = null): ImportResult {
        val input = source.open() ?: return ImportResult.Failed("PACKAGE_NOT_FOUND", source.label)
        return try {
            resetStaging()
            input.use { unzip(it, stagingDir) }
            val deltaFile = File(stagingDir, ContentFormat.DELTA)
            if (!deltaFile.isFile) throw PackageError("DELTA_INVALID", "差分包缺 delta.json")
            val delta = ContentFormat.parseDelta(deltaFile.readBytes())
            val current = state().active?.let { load(it) } ?: throw PackageError("DELTA_NO_BASE", "终端还没有可用版本，不能应用差分包")
            if (delta.baseContentHash != current.manifest.contentHash) {
                throw PackageError("DELTA_BASE_MISMATCH", "差分包基于 ${delta.baseContentHash.take(12)}，终端当前是 ${current.manifest.contentHash.take(12)}")
            }
            val shipped = delta.added.map { it.path }.toSet()
            // 补齐未变化的文件：json 从当前槽复制；blobs 已在共享目录
            val target = ContentFormat.parseManifest(File(stagingDir, ContentFormat.MANIFEST).readBytes())
            for (f in target.files) {
                if (f.path in shipped || f.path.startsWith("blobs/")) continue
                val from = current.file(f.path)
                if (!from.isFile) throw PackageError("DELTA_BASE_MISMATCH", "当前版本缺 ${f.path}")
                from.copyTo(File(stagingDir, f.path), overwrite = true)
            }
            deltaFile.delete()
            commitStaging(onFile)
        } catch (e: PackageError) {
            ImportResult.Failed(e.key, e.message ?: "")
        } catch (e: Exception) {
            ImportResult.Failed("PACKAGE_UNREADABLE", e.message ?: e.javaClass.simpleName)
        } finally {
            stagingDir.deleteRecursively()
        }
    }

    /** 回滚到上一版本（还在本地时秒切）；返回切换后的版本，没有可回滚的返回 null */
    @Synchronized
    fun rollback(): LoadedPackage? {
        val s = state()
        val prev = s.previous ?: return null
        val pkg = runCatching { verifySlot(prev); load(prev) }.getOrNull() ?: return null
        writeState(SlotState(active = prev, previous = s.active))
        return pkg
    }

    /** 清空全部内容（维护用）。 */
    @Synchronized
    fun clear() {
        root.deleteRecursively()
    }

    /**
     * 原子切换：解包与逐文件校验都在暂存区与备用槽里做，当前槽一直不动；全部通过后只靠翻转 state.json（临时文件 + fsync + rename）
     * 换指针。指针没写成（抛异常）时 state.json 仍指向旧槽；写成了但新版本读不出来（自检失败）时翻回旧指针。两种情况旧内容都继续可用。
     */
    private fun commitStaging(onFile: FileCheckListener? = null): ImportResult {
        val manifestBytes = File(stagingDir, ContentFormat.MANIFEST).takeIf { it.isFile }?.readBytes()
            ?: throw PackageError("PACKAGE_INVALID", "缺 manifest.json")
        val sig = File(stagingDir, ContentFormat.SIGNATURE).takeIf { it.isFile }?.readText()
            ?: throw PackageError("SIGNATURE_MISSING", "缺 manifest.sig")
        val manifest = runCatching { ContentFormat.parseManifest(manifestBytes) }
            .getOrElse { throw PackageError("PACKAGE_INVALID", "清单无法解析：${it.message}") }
        if (manifest.format != ContentFormat.FORMAT || manifest.formatVersion != ContentFormat.FORMAT_VERSION) {
            throw PackageError("FORMAT_UNSUPPORTED", "${manifest.format} v${manifest.formatVersion}")
        }
        val key = trust.keyFor(manifest.keyId) ?: throw PackageError("SIGNATURE_UNTRUSTED", "签名密钥 ${manifest.keyId} 不在信任列表")
        if (!ContentFormat.verifyManifest(manifestBytes, sig, key)) throw PackageError("SIGNATURE_INVALID", "清单签名校验失败")
        if (ContentFormat.contentHashOf(manifest.files) != manifest.contentHash) throw PackageError("HASH_MISMATCH", "内容哈希与文件清单不符")

        val current = state().active
        if (current != null) {
            val cur = runCatching { load(current) }.getOrNull()
            if (cur != null && cur.manifest.contentHash == manifest.contentHash) return ImportResult.Unchanged(cur)
        }

        // 逐文件校验：blobs 可以来自包内或已在共享目录（差分包不重复带）
        blobDir.mkdirs()
        for ((i, f) in manifest.files.withIndex()) {
            if (!ContentFormat.safePath(f.path)) throw PackageError("PACKAGE_INVALID", "不安全的路径 ${f.path}")
            val staged = File(stagingDir, f.path)
            val existing = if (f.path.startsWith("blobs/")) File(blobDir, f.path.removePrefix("blobs/")) else null
            val file = when {
                staged.isFile -> staged
                existing?.isFile == true -> existing
                else -> throw PackageError("FILE_MISSING", f.path)
            }
            if (file.length() != f.size) throw PackageError("HASH_MISMATCH", "${f.path} 大小不符")
            if (ContentFormat.sha256Hex(file) != f.sha256) throw PackageError("HASH_MISMATCH", "${f.path} 哈希不符")
            onFile?.onFile(i + 1, manifest.files.size, f.path)
        }

        val target = if (current == "a") "b" else "a"
        val slot = File(slotsDir, target)
        slot.deleteRecursively()
        slot.mkdirs()
        for (f in manifest.files) {
            val staged = File(stagingDir, f.path)
            if (!staged.isFile) continue
            val dest = if (f.path.startsWith("blobs/")) File(blobDir, f.path.removePrefix("blobs/")) else File(slot, f.path)
            dest.parentFile?.mkdirs()
            if (!dest.isFile) moveOrCopy(staged, dest)
        }
        File(slot, ContentFormat.MANIFEST).writeBytes(manifestBytes)
        File(slot, ContentFormat.SIGNATURE).writeText(sig)

        val before = state()
        // 翻指针：写不进（存储故障、只读）时 state.json 仍是旧的，旧内容照常可用
        runCatching { writeState(SlotState(active = target, previous = before.active)) }
            .onFailure { throw PackageError("SWITCH_FAILED", "切换失败，保留当前版本：${it.message ?: it.javaClass.simpleName}") }
        val loaded = runCatching { load(target) }.getOrElse {
            // 自检失败：翻回上一槽
            writeState(before)
            throw PackageError("SELF_CHECK_FAILED", it.message ?: "读取新版本失败")
        }
        collectGarbage()
        return ImportResult.Activated(loaded, replaced = before.active?.let { runCatching { load(it).manifest.contentHash }.getOrNull() })
    }

    private fun load(slot: String): LoadedPackage {
        val dir = File(slotsDir, slot)
        val manifest = ContentFormat.parseManifest(File(dir, ContentFormat.MANIFEST).readBytes())
        fun read(path: String) = File(dir, path).readBytes()
        val paths = manifest.files.map { it.path }.toSet()
        val spaces = ContentFormat.parseSpaces(read("spaces.json"))
        val pois = if ("pois.json" in paths) ContentFormat.parsePois(read("pois.json")) else PackagePois(emptyList())
        val routes = if ("routes.json" in paths) ContentFormat.parseRoutes(read("routes.json")) else PackageRoutes(emptyList(), emptyList())
        // 设备层（v1.1）：按选用的设备位 / 本机 ID 取 devices/<设备位>.json；v1.0 包只有包根 device.json
        val device = ContentSelect.deviceLayerPath(manifest.deviceLayers, paths, selectedSlot(), deviceId)
            ?.let { ContentFormat.parseDevice(read(it)) }
        val pkg = LoadedPackage(slot, manifest, spaces, pois, routes, device, dir, blobDir)
        for (space in spaces.spaces) {
            if (!pkg.file(space.basemap.file).isFile) error("缺底图 ${space.basemap.file}")
        }
        return pkg
    }

    /** 快速复核一个槽：签名与文件存在（回滚前用；完整哈希在导入时已做过） */
    private fun verifySlot(slot: String) {
        val dir = File(slotsDir, slot)
        val bytes = File(dir, ContentFormat.MANIFEST).readBytes()
        val manifest = ContentFormat.parseManifest(bytes)
        val key = trust.keyFor(manifest.keyId) ?: throw PackageError("SIGNATURE_UNTRUSTED", manifest.keyId)
        if (!ContentFormat.verifyManifest(bytes, File(dir, ContentFormat.SIGNATURE).readText(), key)) throw PackageError("SIGNATURE_INVALID", slot)
    }

    /** 回收两个槽都不再引用的 blobs */
    private fun collectGarbage() {
        val keep = mutableSetOf<String>()
        for (slot in listOfNotNull(state().active, state().previous)) {
            val m = runCatching { ContentFormat.parseManifest(File(File(slotsDir, slot), ContentFormat.MANIFEST).readBytes()) }.getOrNull() ?: continue
            m.files.filter { it.path.startsWith("blobs/") }.forEach { keep += it.path.removePrefix("blobs/") }
        }
        blobDir.listFiles()?.filter { it.name !in keep }?.forEach { it.delete() }
    }

    private fun state(): SlotState =
        runCatching { ContentFormat.json.decodeFromString(SlotState.serializer(), stateFile.readText()) }.getOrDefault(SlotState())

    private fun writeState(state: SlotState) {
        root.mkdirs()
        val tmp = File(root, "state.json.tmp")
        tmp.outputStream().use {
            it.write(ContentFormat.json.encodeToString(SlotState.serializer(), state).toByteArray())
            it.fd.sync()
        }
        // 原子替换：不先删旧 state.json（删了再改名失败会丢掉指向旧槽的指针）
        java.nio.file.Files.move(
            tmp.toPath(),
            stateFile.toPath(),
            java.nio.file.StandardCopyOption.ATOMIC_MOVE,
            java.nio.file.StandardCopyOption.REPLACE_EXISTING,
        )
    }

    private fun resetStaging() {
        stagingDir.deleteRecursively()
        stagingDir.mkdirs()
    }

    private fun moveOrCopy(from: File, to: File) {
        if (!from.renameTo(to)) {
            from.copyTo(to, overwrite = true)
            from.delete()
        }
    }

    private fun unzip(input: InputStream, dest: File) {
        var total = 0L
        ZipInputStream(input.buffered()).use { zip ->
            while (true) {
                val entry = zip.nextEntry ?: break
                if (entry.isDirectory) continue
                if (!ContentFormat.safePath(entry.name)) throw PackageError("PACKAGE_INVALID", "不安全的路径 ${entry.name}")
                val out = File(dest, entry.name)
                out.parentFile?.mkdirs()
                out.outputStream().use { o ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = zip.read(buf)
                        if (n < 0) break
                        total += n
                        if (total > MAX_PACKAGE_BYTES) throw PackageError("PACKAGE_TOO_LARGE", "超过 ${MAX_PACKAGE_BYTES / (1 shl 30)} GB")
                        o.write(buf, 0, n)
                    }
                }
            }
        }
    }

    private class PackageError(val key: String, message: String) : Exception(message)

    companion object {
        /** 单包解压上限（防 zip 炸弹）；超大底图走差分与单独下载 */
        const val MAX_PACKAGE_BYTES: Long = 4L shl 30
    }
}
