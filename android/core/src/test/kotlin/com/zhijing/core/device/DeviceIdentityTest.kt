package com.zhijing.core.device

import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import kotlin.random.Random

class DeviceIdentityTest {
    @get:Rule
    val tmp = TemporaryFolder()

    @Test
    fun `设备码 8 位且不含 0 O 1 I`() {
        val gen = DeviceCodeGenerator(Random(42))
        repeat(2000) {
            val code = gen.next()
            assertEquals(8, code.length)
            assertTrue(code, DeviceCodeGenerator.isValid(code))
            assertTrue(code, code.none { it in "0O1I" })
        }
    }

    @Test
    fun `设备码分布覆盖整个字母表`() {
        val gen = DeviceCodeGenerator(Random(7))
        val seen = (1..500).flatMap { gen.next().toList() }.toSet()
        assertEquals(DeviceCodeGenerator.ALPHABET.toSet(), seen)
    }

    @Test
    fun `isValid 拒绝错误长度与易混字符`() {
        assertFalse(DeviceCodeGenerator.isValid("ABCD234"))
        assertFalse(DeviceCodeGenerator.isValid("ABCD2340"))
        assertFalse(DeviceCodeGenerator.isValid("ABCDO234"))
        assertFalse(DeviceCodeGenerator.isValid("abcd2345"))
        assertTrue(DeviceCodeGenerator.isValid("ABCD2345"))
    }

    @Test
    fun `首次生成后持久化，重开存储读回同一份`() = runTest {
        val file = tmp.newFolder().resolve("${DeviceIdentityRepository.STORE_NAME}.preferences_pb")

        val job1 = Job()
        val store1 = PreferenceDataStoreFactory.create(scope = CoroutineScope(Dispatchers.IO + job1)) { file }
        val repo1 = DeviceIdentityRepository(store1)
        val first = repo1.getOrCreate()
        assertEquals(first, repo1.getOrCreate())
        assertTrue(DeviceCodeGenerator.isValid(first.deviceCode))
        job1.cancelAndJoin()

        // 模拟进程重启：同一文件新开一个 DataStore，生成器换种子也不应改变已存的身份
        val job2 = Job()
        val store2 = PreferenceDataStoreFactory.create(scope = CoroutineScope(Dispatchers.IO + job2)) { file }
        val repo2 = DeviceIdentityRepository(store2, DeviceCodeGenerator(Random(99)))
        assertEquals(first, repo2.getOrCreate())
        job2.cancelAndJoin()
    }

    @Test
    fun `不同存储生成不同身份`() = runTest {
        val jobA = Job()
        val jobB = Job()
        val a = DeviceIdentityRepository(
            PreferenceDataStoreFactory.create(scope = CoroutineScope(Dispatchers.IO + jobA)) { tmp.newFolder().resolve("a.preferences_pb") },
        ).getOrCreate()
        val b = DeviceIdentityRepository(
            PreferenceDataStoreFactory.create(scope = CoroutineScope(Dispatchers.IO + jobB)) { tmp.newFolder().resolve("b.preferences_pb") },
        ).getOrCreate()
        assertNotEquals(a.deviceId, b.deviceId)
        jobA.cancelAndJoin()
        jobB.cancelAndJoin()
    }

    @Test
    fun `分组显示为 4 加 4`() {
        assertEquals("ABCD 2345", DeviceIdentity("id", "ABCD2345").groupedCode)
    }
}
