package com.zhijing.terminal.standby

import org.junit.Assert.assertEquals
import org.junit.Test

class TerminalPerfTest {
    @Test
    fun lowMemoryOrTwoCoresIsLowTier() {
        assertEquals(TerminalPerfTier.LOW, TerminalPerf.classify(1_024, lowRamDevice = false, cores = 8))
        assertEquals(TerminalPerfTier.LOW, TerminalPerf.classify(4_096, lowRamDevice = true, cores = 8))
        assertEquals(TerminalPerfTier.LOW, TerminalPerf.classify(4_096, lowRamDevice = false, cores = 2))
        assertEquals(TerminalPerfTier.LOW, TerminalPerf.classify(4_096, lowRamDevice = false, cores = 0))
    }

    @Test
    fun normalBoxesKeepTheFullBackground() {
        assertEquals(TerminalPerfTier.NORMAL, TerminalPerf.classify(4_096, lowRamDevice = false, cores = 4))
        assertEquals(TerminalPerfTier.NORMAL, TerminalPerf.classify(8_192, lowRamDevice = false, cores = 8))
    }
}
