package com.zhijing.terminal.provisioning

import android.content.Context
import android.os.Build
import android.os.Environment
import android.os.storage.StorageManager
import android.os.storage.StorageVolume
import com.zhijing.core.server.NetConfig
import com.zhijing.core.server.NetConfigParser
import java.io.File

sealed interface UsbReadResult {
    data object NoDrive : UsbReadResult
    data object NoFile : UsbReadResult
    data class Unreadable(val reason: String) : UsbReadResult
    data class Invalid(val reason: String) : UsbReadResult
    data class Found(val config: NetConfig, val fingerprint: String) : UsbReadResult
}

/**
 * U 盘配网：读可移动存储根目录的 `zhijing-net.json`（格式见 [NetConfigParser]）。
 * Android 9–10 需要读存储权限（Device Owner 自动授予）；Android 11+ 读 U 盘里的非媒体文件需要「所有文件访问」，
 * 装机时 `adb shell appops set com.zhijing.terminal MANAGE_EXTERNAL_STORAGE allow`，没有授权时如实提示读不到。
 */
class UsbNetConfigReader(private val context: Context) {
    fun read(): UsbReadResult {
        val roots = removableRoots()
        if (roots.isEmpty()) return UsbReadResult.NoDrive
        var unreadable: String? = null
        for (root in roots) {
            val file = File(root, FILE_NAME)
            val text = try {
                if (!file.exists()) continue
                file.readText()
            } catch (e: SecurityException) {
                unreadable = "没有读取 U 盘的权限"
                continue
            } catch (e: Exception) {
                unreadable = "读取失败：${e.javaClass.simpleName}"
                continue
            }
            return NetConfigParser.parse(text).fold(
                onSuccess = { UsbReadResult.Found(it, text.hashCode().toString()) },
                onFailure = { UsbReadResult.Invalid(it.message ?: "文件格式不对") },
            )
        }
        return unreadable?.let { UsbReadResult.Unreadable(it) } ?: UsbReadResult.NoFile
    }

    /** 已挂载的可移动存储根目录（U 盘配网与 U 盘内容包共用） */
    fun removableRoots(): List<File> {
        val sm = context.getSystemService(StorageManager::class.java)
        return sm.storageVolumes
            .filter { it.isRemovable && it.state == Environment.MEDIA_MOUNTED }
            .mapNotNull { dirOf(it) }
    }

    private fun dirOf(volume: StorageVolume): File? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            volume.directory
        } else {
            // API 28–29 没有公开的 getDirectory，取隐藏的 getPathFile（各厂 ROM 都保留）
            runCatching { volume.javaClass.getMethod("getPathFile").invoke(volume) as? File }.getOrNull()
        }

    companion object {
        const val FILE_NAME = "zhijing-net.json"
    }
}
