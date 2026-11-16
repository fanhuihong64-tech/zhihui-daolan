package com.zhijing.core.media

/**
 * 按字节上限的 LRU 缓存（纯 Kotlin，不依赖 Android）：图片解码结果按 [sizeOf] 计内存，
 * 超过 [maxBytes] 就按最久未用的先丢，弱盒子不会因为几张几千万像素的图把内存吃满。
 *
 * 淘汰只丢引用、不 recycle：位图可能正在界面上显示，由 GC 回收；缓存只管「占多少」。
 */
class ByteBudgetCache<K : Any, V : Any>(maxBytes: Int, private val sizeOf: (V) -> Int) {
    val maxBytes: Int = maxBytes.coerceAtLeast(0)

    private val entries = LinkedHashMap<K, V>(0, 0.75f, true)
    private var used = 0

    /** 当前占用字节 */
    val usedBytes: Int get() = synchronized(this) { used }

    /** 当前条数 */
    val size: Int get() = synchronized(this) { entries.size }

    operator fun get(key: K): V? = synchronized(this) { entries[key] }

    /**
     * 放入一条：同一个 key 覆盖时先扣掉旧的；单条就超过总上限时只解不缓存（返回 false），
     * 仍然把最久未用的条目挤出去，给这张图腾地方。
     */
    fun put(key: K, value: V): Boolean = synchronized(this) {
        val bytes = sizeOf(value).coerceAtLeast(0)
        entries.remove(key)?.let { old -> used -= sizeOf(old).coerceAtLeast(0) }
        if (bytes > maxBytes) {
            trimTo(maxBytes)
            return@synchronized false
        }
        entries[key] = value
        used += bytes
        trimTo(maxBytes)
        true
    }

    fun remove(key: K): V? = synchronized(this) {
        entries.remove(key)?.also { used -= sizeOf(it).coerceAtLeast(0) }
    }

    fun clear() = synchronized(this) {
        entries.clear()
        used = 0
    }

    private fun trimTo(limit: Int) {
        val it = entries.entries.iterator()
        while (used > limit && it.hasNext()) {
            val entry = it.next()
            used -= sizeOf(entry.value).coerceAtLeast(0)
            it.remove()
        }
    }
}
