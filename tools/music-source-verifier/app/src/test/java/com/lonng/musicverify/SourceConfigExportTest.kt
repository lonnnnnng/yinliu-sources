package com.lonng.musicverify

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Test

/** long: 所有凭据均为虚构值，测试只确认配置整理与拒绝条件，不请求音乐平台。 */
class SourceConfigExportTest {
    @Test fun neteaseCopiesOnlyRequiredCredentialWithoutLosingEquals() {
        assertEquals("MUSIC_U=fixture==", SourceConfigExport.web("wy", "tracking=ignored; MUSIC_U=fixture==; __csrf=unused"))
    }

    @Test fun anonymousAndMissingLoginAreRejected() {
        assertThrows(IllegalArgumentException::class.java) { SourceConfigExport.web("wy", "") }
        assertThrows(IllegalArgumentException::class.java) { SourceConfigExport.web("wy", "tracking=only") }
        assertThrows(IllegalArgumentException::class.java) { SourceConfigExport.kugou("token=fixture;userid=0") }
        assertThrows(IllegalArgumentException::class.java) { SourceConfigExport.kugou("userid=123") }
    }

    @Test fun webCandidatesRemainSeparateAndNormalizeSpacing() {
        assertEquals("key=one;other=two==", SourceConfigExport.web("tx", " key=one ; other=two==;"))
        assertEquals("key=three", SourceConfigExport.web("mg", "key=three"))
        assertEquals("key=four", SourceConfigExport.web("kw", "key=four"))
        assertThrows(IllegalArgumentException::class.java) { SourceConfigExport.web("kg", "token=fixture;userid=123") }
    }

    @Test fun kugouCopiesPairedFieldsAndExcludesUnrelatedCookies() {
        assertEquals("token=fixture;userid=123;KUGOU_API_MID=456;KUGOU_API_GUID=abc-def;dfid=device",
            SourceConfigExport.kugou("tracking=ignored;dfid=device;KUGOU_API_GUID=abc-def;userid=123;token=fixture;KUGOU_API_MID=456"))
    }

    @Test fun missingDfidAndPlaceholderDoNotInventFingerprint() {
        assertEquals("token=fixture;userid=123", SourceConfigExport.kugou("token=fixture;userid=123"))
        assertEquals("token=fixture;userid=123;KUGOU_API_MID=456", SourceConfigExport.kugou("token=fixture;userid=123;mid=456;dfid=-"))
    }

    @Test fun unpairedAndConflictingDeviceFieldsAreRejected() {
        for (tail in listOf("dfid=device", "mid=123;KUGOU_API_MID=456", "mid=bad device", "guid=a;KUGOU_API_GUID=b")) {
            assertThrows(IllegalArgumentException::class.java) { SourceConfigExport.kugou("token=fixture;userid=123;$tail") }
        }
    }

    @Test fun duplicateCredentialConflictsNeverChooseAnAccountSilently() {
        assertEquals("MUSIC_U=same", SourceConfigExport.web("wy", "MUSIC_U=same;MUSIC_U=same"))
        val error = assertThrows(IllegalArgumentException::class.java) { SourceConfigExport.web("wy", "MUSIC_U=private-one;MUSIC_U=private-two") }
        assertFalse(error.message.orEmpty().contains("private"))
    }

    @Test fun malformedAndOversizedCandidatesDoNotLeakInErrors() {
        for (cookie in listOf("MUSIC_U=private\n", "MUSIC_U=private\u0000", "MUSIC_U=private;broken", "MUSIC_U=" + "x".repeat(4096))) {
            val error = assertThrows(IllegalArgumentException::class.java) { SourceConfigExport.web("wy", cookie) }
            assertFalse(error.message.orEmpty().contains("private"))
        }
    }
}
